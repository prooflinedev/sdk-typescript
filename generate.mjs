import { readFile, writeFile } from "node:fs/promises";

const document = JSON.parse(
  await readFile(new URL("./openapi.public.json", import.meta.url), "utf8"),
);
const methods = [];
const aliases = [];
const ids = new Set();
const revisionHeaderNames = ["If-Match", "If-None-Match", "Idempotency-Key"];
let usesETag = false;
let usesNotModified = false;
const httpMethods = new Set([
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
]);

function operationDocs({ summary, description }) {
  const text = [summary, description].filter(Boolean).join("\n\n").trim();
  if (!text) return "";
  const lines = text
    .replaceAll("*/", "*\\/")
    .split(/\r\n?|\n/)
    .map((line) => `   * ${line}`.trimEnd());
  return ["  /**", ...lines, "   */", ""].join("\n");
}

function declaredHeaders(parameters) {
  return parameters.flatMap((parameter) => {
    const ref = parameter.$ref?.match(/^#\/components\/parameters\/([^/]+)$/);
    if (ref) {
      const key = ref[1].replace(/~1/g, "/").replace(/~0/g, "~");
      parameter = document.components?.parameters?.[key];
    }
    return parameter?.in === "header" ? [parameter.name] : [];
  });
}

for (const [path, item] of Object.entries(document.paths)) {
  for (const [method, operation] of Object.entries(item)) {
    if (!httpMethods.has(method)) continue;
    const id = operation.operationId;
    if (!/^[a-z][a-z0-9_]*$/.test(id) || ids.has(id)) {
      throw new Error(
        "each public operation requires a unique, stable operationId",
      );
    }
    ids.add(id);
    // The v2 operation below also exports the original requestReview name.
    if (id === "request_review") continue;
    const name = id.replace(/_([a-z])/g, (_, char) => char.toUpperCase());
    const type = name[0].toUpperCase() + name.slice(1);
    const responses = Object.entries(operation.responses);
    const success = responses.find(([status]) => /^2\d\d$/.test(status))?.[1];
    const reference = success?.content?.["application/json"]?.schema?.$ref;
    if (id === "export_reviews") {
      const media = success?.content;
      const rows = document.components?.schemas?.ExportRow?.anyOf;
      if (
        path !== "/api/v1/organizations/{org_id}/exports/{dataset}" ||
        method !== "get" ||
        Object.keys(media ?? {})
          .sort()
          .join(",") !== "application/x-ndjson,text/csv" ||
        Object.values(media).some(
          (value) =>
            value.schema?.$ref !==
              "#/components/schemas/ReviewsMetadataStream" ||
            value["x-proofline-row-schema"]?.$ref !==
              "#/components/schemas/ExportRow",
        ) ||
        !Array.isArray(rows) ||
        rows.length !== 5 ||
        rows.some(
          (row) =>
            row === null ||
            typeof row !== "object" ||
            Object.keys(row).join(",") !== "$ref",
        ) ||
        rows
          .map((row) => row.$ref)
          .sort()
          .join(",") !==
          "#/components/schemas/FindingOutcomesExportRow,#/components/schemas/FindingValidationsExportRow,#/components/schemas/FindingsExportRow,#/components/schemas/ReviewsExportRow,#/components/schemas/SpendExportRow"
      ) {
        throw new Error(
          "export_reviews requires its declared metadata stream and row schemas",
        );
      }
      // The handwritten export helper decodes the two stream formats and headers.
      continue;
    }
    if (
      Object.keys(success?.content ?? {}).join(",") !== "application/json" ||
      !reference?.startsWith("#/components/schemas/")
    ) {
      throw new Error(`${id} requires a named response schema`);
    }
    const response = reference.slice("#/components/schemas/".length);
    const parameters = [
      ...(operation.parameters ?? []),
      ...(item.parameters ?? []),
    ];
    // Bearer SDK examples include an empty path object for collection reads.
    // Accept that spelling and a zero-argument call without admitting selectors.
    const emptyRead =
      method === "get" &&
      parameters.length === 0 &&
      operation.requestBody === undefined &&
      operation.security?.some((scheme) => "bearerAuth" in scheme);
    const parameterType = emptyRead
      ? "{ path?: Record<string, never> }"
      : `paths[${JSON.stringify(path)}][${JSON.stringify(method)}]["parameters"]`;
    aliases.push(`export type ${type}Parameters = ${parameterType};`);
    let bodyParameter = "";
    let bodyArgument = "";
    if (operation.requestBody !== undefined) {
      const body = operation.requestBody;
      const reference = body.content?.["application/json"]?.schema?.$ref;
      if (
        Object.keys(body.content ?? {}).join(",") !== "application/json" ||
        !reference?.startsWith("#/components/schemas/")
      ) {
        throw new Error(`${id} requires a named JSON request schema`);
      }
      aliases.push(
        `export type ${type}Body = NonNullable<paths[${JSON.stringify(path)}][${JSON.stringify(method)}]["requestBody"]>["content"]["application/json"];`,
      );
      bodyParameter = `, body${body.required === true ? "" : "?"}: ${type}Body`;
      bodyArgument = ", body";
    }
    const names = declaredHeaders(parameters);
    const headers = revisionHeaderNames.flatMap((name) => {
      const declared = names.find(
        (value) => value.toLowerCase() === name.toLowerCase(),
      );
      return declared
        ? [
            `${JSON.stringify(name)}: parameters.header?.[${JSON.stringify(declared)}]`,
          ]
        : [];
    });
    const etag = responses.some(
      ([status, response]) =>
        /^2(?:\d\d|XX)$/.test(status) &&
        Object.keys(response.headers ?? {}).some(
          (name) => name.toLowerCase() === "etag",
        ),
    );
    usesETag ||= etag;
    const schema = `components["schemas"][${JSON.stringify(response)}]`;
    if (id === "request_pull_review") {
      aliases.push(
        "export type RequestReviewParameters = RequestPullReviewParameters;",
        "export type RequestReviewBody = RequestPullReviewBody;",
      );
      methods.push(`${operationDocs(operation)}  requestReview(parameters: RequestReviewParameters, body?: RequestReviewBody): Promise<${schema}> {
    return this.requestPullReview(parameters, body);
  }`);
    }
    // These reads returned the decoded body before their ETag was documented.
    const retainBodyRead =
      etag &&
      ["get_config", "get_repo_config", "get_configuration_schema"].includes(
        id,
      );
    const variants = retainBodyRead
      ? [
          [name, false],
          [`${name}WithRevision`, true],
        ]
      : [[name, etag]];
    for (const [methodName, withRevision] of variants) {
      const revision = [];
      if (headers.length) revision.push(`headers: { ${headers.join(", ")} }`);
      if (withRevision) revision.push("etag: true");
      const conditional = withRevision && "304" in operation.responses;
      usesNotModified ||= conditional;
      if (conditional) revision.push("notModified: true");
      const revisionArgument = revision.length
        ? `${bodyArgument || ", undefined"}, { ${revision.join(", ")} }`
        : bodyArgument;
      const result = withRevision
        ? `RevisionResponse<${schema}>${conditional ? " | NotModified" : ""}`
        : schema;
      methods.push(`${operationDocs(operation)}  ${methodName}(parameters: ${type}Parameters${emptyRead ? " = {}" : bodyParameter}): Promise<${result}> {
    return this.invoke(${JSON.stringify(method.toUpperCase())}, ${JSON.stringify(path)}, parameters${revisionArgument});
  }`);
    }
  }
}
const output = `// Generated from the public operationIds. Regenerate with pnpm generate.
import type { components, paths } from "./schema.js";
import type { Invoke${usesNotModified ? ", NotModified" : ""}${usesETag ? ", RevisionResponse" : ""} } from "./transport.js";

${aliases.join("\n")}

export class Operations {
  constructor(private readonly invoke: Invoke) {}

${methods.join("\n\n")}
}
`;
const destination = new URL("src/operations.ts", import.meta.url);
if (process.argv.includes("--check")) {
  if ((await readFile(destination, "utf8")) !== output) {
    throw new Error("public operations differ; run pnpm generate");
  }
} else {
  await writeFile(destination, output);
}
