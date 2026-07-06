# Sandbox Task Workbench container image. The tag MUST track the
# installed @cloudflare/sandbox version (apps/cloud/package.json) —
# the SDK and the in-container control plane are released together.
FROM docker.io/cloudflare/sandbox:0.12.3

# Lean on purpose: base ships Python 3.11, Node, git. Add packages
# only as real task patterns demand — image size is cold-start time.
