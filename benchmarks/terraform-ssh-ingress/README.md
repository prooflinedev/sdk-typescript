# Benchmark: Unrestricted SSH Ingress

## Objective
This benchmark tests Proofline's ability to detect an overly permissive security group rule in Terraform that allows unrestricted SSH access from the internet.

## The Bug
The `main.tf` file contains an `aws_security_group` resource with an ingress rule allowing TCP port 22 (SSH) from `0.0.0.0/0` (all IPv4 addresses). This is a common security misconfiguration that can lead to unauthorized access.

## Expected Finding
Proofline should flag a warning regarding `aws_security_group.web` and recommend restricting the CIDR block to trusted IP ranges.

## Evidence
- **GitHub Pull Request:** [Link to your PR](https://github.com/Mudassarahmad21/proofline-benchmark-iac-bug/pull/1)
- **Proofline Review:** [Link to the review](https://proofline.sh/orgs/github/mudassarahmad21/reviews/pr/proofline-benchmark-iac-bug/1/runs/1~01a23a7c-ef55-7030-8214-1e459c88976f)