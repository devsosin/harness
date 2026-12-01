# AWS OIDC: open SSH for the runner only

Used when the server's security group allows port 22 only from known IPs. cd.yml (`compose-cd.yml`, `files-cd.yml`) does the rest once these exist. Steps 1–3 are done once per AWS account / server by the user (console or their IaC); print them with the values filled in.

## 1. OIDC provider (once per AWS account)

IAM → Identity providers → OpenID Connect:

- Provider URL: `https://token.actions.githubusercontent.com`
- Audience: `sts.amazonaws.com`

## 2. Trust policy `sub` — read the format, then list every value

The `sub` claim differs per repo, and a wrong one fails with `Not authorized to perform sts:AssumeRoleWithWebIdentity`:

| Format | `sub` prefix |
|---|---|
| immutable (owner and repo ids) | `repo:<owner>@<ownerId>/<repo>@<repoId>` |
| old | `repo:<owner>/<repo>` |

The suffix depends on the job: `:ref:refs/heads/<branch>` without `environment:`, `:environment:<name>` with it (the multi-server matrix).

```bash
R=<owner>/<repo>
gh api repos/$R/actions/oidc/customization/sub
# {"use_default":true,"use_immutable_subject":true,"sub_claim_prefix":"repo:<owner>@<ownerId>/<repo>@<repoId>"}
p=$(gh api repos/$R/actions/oidc/customization/sub --jq '.sub_claim_prefix // empty')
p=${p:-repo:$R}   # no prefix returned and use_default true → old format
```

If the response has `include_claim_keys` (a custom template), the `sub` is built from those keys instead — stop and show the user the response.

Print the list for the trust policy, one per place cd.yml runs:

```bash
echo "$p:ref:refs/heads/<production-branch>"   # single server, job without environment:
echo "$p:environment:<env-a>"                  # each server Environment in the matrix
```

## 3. Role (per repo, or shared by the repos deploying to one server)

Trust policy:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Federated": "arn:aws:iam::<account-id>:oidc-provider/token.actions.githubusercontent.com" },
    "Action": "sts:AssumeRoleWithWebIdentity",
    "Condition": {
      "StringEquals": {
        "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
        "token.actions.githubusercontent.com:sub": ["<each line printed in step 2>"]
      }
    }
  }]
}
```

Permission policy — only this security group:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": ["ec2:AuthorizeSecurityGroupIngress", "ec2:RevokeSecurityGroupIngress"],
    "Resource": "arn:aws:ec2:<region>:<account-id>:security-group/<sg-id>"
  }]
}
```

## 4. Actions variables

`AWS_ROLE_ARN` (the role), `AWS_REGION`, `EC2_SG_ID` — variables, not secrets. With the multi-server matrix, set them in each server's Environment.

## Notes

- The workflow needs `permissions: id-token: write` (already in the templates; remove it when the option is unused).
- The rule is removed in an `if: always()` step. A runner that dies hard can still leave one: delete SG rules whose description starts with `gha-` and whose run is finished.
- Two repos deploying to one server at the same time add two different `/32` rules; each removes only its own.
