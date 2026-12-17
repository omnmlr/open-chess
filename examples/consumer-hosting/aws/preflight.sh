#!/usr/bin/env bash
# Inspect the signed-in account and verify the official ARM AMI. Never launches a host.
set -euo pipefail

region=us-east-1
[[ $# == 1 && $1 =~ ^[0-9]{12}$ ]] || {
  printf 'Usage: bash %s EXPECTED_12_DIGIT_AWS_ACCOUNT_ID\n' "$0" >&2
  exit 2
}
expected=$1
command -v aws >/dev/null || { printf 'AWS CLI v2 is required.\n' >&2; exit 2; }

# Auth is inherited from an already approved temporary session or CloudShell.
# Do not use a repo-local credentials file, prompt for secrets, or print identity.
awsp() { AWS_PAGER="" aws --no-cli-pager --region "$region" "$@"; }
account=$(awsp sts get-caller-identity --query Account --output text)
[[ $account == "$expected" ]] || {
  printf 'Refusing: signed-in AWS account does not match the expected account.\n' >&2
  exit 3
}
# Canonical publishes this regional public SSM parameter and AMI under its official account.
ami=$(awsp ssm get-parameter --name /aws/service/canonical/ubuntu/server/24.04/stable/current/arm64/hvm/ebs-gp3/ami-id --query 'Parameter.Value' --output text)
[[ $ami =~ ^ami-[0-9a-f]{17}$ ]] || {
  printf 'Refusing: the Canonical parameter did not return a current AMI ID.\n' >&2
  exit 4
}
identity=$(awsp ec2 describe-images --image-ids "$ami" --owners 099720109477 \
  --filters 'Name=name,Values=ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-arm64-server-*' \
  --query 'Images[0].[Architecture,State,RootDeviceName,RootDeviceType,VirtualizationType,ImageId]' --output text)
[[ $identity == $(printf 'arm64\tavailable\t/dev/sda1\tebs\thvm\t%s' "$ami") ]] || {
  printf 'Refusing: Canonical AMI image details did not match the pilot template.\n' >&2
  exit 4
}
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
awsp cloudformation validate-template --template-body "file://$script_dir/pilot.yaml" --query 'Parameters[].ParameterKey' --output text >/dev/null
printf 'Preflight passed for %s (AMI %s). No resources created.\n' "$region" "$ami"
printf 'Check Billing → Credits and set cost alerts before a separate change-set review.\n'
