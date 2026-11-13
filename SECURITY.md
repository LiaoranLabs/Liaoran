# Security

Send vulnerability reports to hello@liaoran.com. Include the affected revision,
reproduction steps and expected impact. Remove credentials and real user data
from examples. Do not disclose exploit details or user data in a public issue.

Security fixes target the current default branch. Older revisions may require
upgrading to receive a fix.

If credentials have been exposed, revoke or rotate them promptly. Removing a
file or rewriting Git history does not revoke a credential or remove copies
from other clones.

Use environment variables, ignored local configuration or your deployment
platform's secret storage for private credentials. Browser analytics project
tokens and Firebase client configuration are public client identifiers, not
server credentials; apply the provider's restrictions and use your own projects.
