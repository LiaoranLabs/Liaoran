# Organization spaces

An organization owns a complete shared tenant. Its members can access every project, task, conversation, file, agent, memory and automation in that tenant according to their organization role. Personal spaces remain independent. Organization data does not belong to the member who created or last edited it.

## Identity and ownership

Authentication always identifies a real user. Each authorized request resolves an immutable context containing the actor user ID, selected tenant ID, space kind and membership role. The tenant ID selects the PostgreSQL RLS scope, Durable Objects, synchronization stream and billing account. Comments and user actions retain the real actor ID.

The `user` table stores both kinds of account: `kind = person` for real people and `kind = organization` for shared virtual accounts. Existing people default to `person` and retain their IDs. New organization IDs use the `org_` prefix. Organizations have a null email and no password, provider account or login session. Real people require a unique non-null email. Authentication, session issuance, token verification and personal-account recovery accept only `person` accounts; organization records are created directly through the organization service.

`X-Liaoran-Space` selects a tenant for authenticated HTTP requests. Omitting it selects the user's personal tenant. WebSocket and streaming requests can carry `spaceId` where custom headers are unavailable. Every transport validates the authenticated user and current membership; a client-provided space ID never grants access by itself. Organization management endpoints authorize the organization in their route directly.

## Membership

| Role | Organization content | Members and settings | Purchases and billing management |
| --- | --- | --- | --- |
| Owner | Read and edit all content | Manage and transfer ownership | Manage |
| Editor | Read and edit all content | View members and leave | View usage |
| Viewer | Read all content | View members and leave | View usage |

Each organization has one owner, recorded only in `user.owner_user_id`. Stored member roles are `editor` or `viewer`; APIs derive the effective `owner` role from that field. Ownership transfer changes the owner and restores writable membership for the previous owner in one transaction. The owner must transfer ownership or delete the organization before leaving or deleting their personal account.

Each person's effective personal plan limits the total active organizations they own: Free allows 1, Pro allows 5 and Max allows 100. Every owned organization counts regardless of its own plan; joined organizations do not count. The effective personal plan uses the same billing rules as usage and purchase flows, including administrative plan overrides and paid service remaining in the current billing period. Missing personal entitlements count as Free, and purchased credits do not change the allowance. Pending and completed organization deletions do not count. Organization subscriptions, credits and resource quotas remain independent of the owner's personal plan.

Creation and receipt of any organization recheck this allowance inside their ownership transaction. Sorted per-person ownership advisory locks precede organization locks and person row locks, serializing concurrent creations and ownership transfers without a global lock. Upgrading the personal plan raises the allowance; downgrading preserves all existing organizations and their contents while preventing additional ownership until the account is below the new limit. `/api/spaces` returns `organizationCreation` with `allowed`, `plan`, `ownedCount` and `limit` so clients can show the personal plan's allowance and upgrade action. Mutations return HTTP 409 with `organization_limit_reached` when the allowance is exhausted.

Invitations target an email address and expire after seven days. Acceptance requires an authenticated account with the matching verified email. An invitation can be accepted once or revoked by the owner. Repeated acceptance does not replace an existing membership role. The accepting member receives a human agent identity in the organization so assignments and authors remain distinguishable.

Membership removal, role reduction and organization deletion invalidate active organization connections. Reads, writes and reconnections revalidate membership. Viewers cannot bypass their role through the mutation endpoint, direct file routes, agent dispatch or terminal WebSockets.

Tasks use `assignee_id` for either an active member or an organization agent. Editors and owners can assign any active member, including viewers, or leave a task unassigned. New tasks default to the creating member when that actor is available; an explicit null assignment remains unassigned. The organization owner filter supports the current member, a selected member, unassigned tasks and agent-owned tasks. Member selections match exact IDs and remain scoped to the signed-in person and selected space. Switching from an agent to a member stops an active run and removes event triggers while preserving dates, recurrence and reminder settings. Offline synchronization and server-side task tools validate membership again before accepting an assignment.

## Persistent model

`user` stores identity, account kind, name, image, owner, routing metadata and deletion progress. `organization_members` stores the unique organization-account and real-user pair with its editor or viewer role. `organization_invitations` stores the recipient, requested role, inviter and acceptance or revocation state. Organization and personal billing records reference `user.id` directly.

Existing tenant tables keep their `tenant_key` partition and RLS policy. An organization uses its organization ID throughout these tables. Its members share one canonical dataset and one change stream. Existing personal rows do not move, and joining an organization does not copy personal data into it.

Organization creation atomically creates its virtual `user` record, owner membership, initial entitlement, owner's human agent identity, default assistant and agreement preference. Removing a member leaves the organization's content and financial records intact.

## Durable Objects and execution

Each organization reuses the existing Durable Object classes with its organization ID:

- `UserData` coordinates its canonical updates, connections and scheduled work.
- `UserWorkspace` persists all organization files and organization MCP connections.
- One Sandbox supplies the organization's execution environment and starts on demand.

There are no project Workspace objects or per-member organization working copies. Projects continue using directories under the tenant's Workspace. Sandbox use is measured once for the shared instance. Multiple agents can execute in the same Sandbox; competing writes to the same file retain the existing execution semantics. Organization sharing does not add Git worktrees or a new file merge protocol.

Agent execution stores the selected tenant and initiating user at dispatch. Space switches cannot redirect an active run's files or charges. Scheduled automations continue using their organization's tenant when no member is online.

## Billing

Organizations have their own subscriptions, entitlements, purchased-credit wallets, usage periods and storage quotas. Personal plans cover personal resources only. Organization ownership transfer preserves the payer identity and existing financial records.

Free teams have zero included monthly AI Credits. Teams spend their own purchased Credits, allowance from a paid team plan or Credits granted by an administrator.

Organization purchases and subscription management use Stripe. Personal mobile subscriptions continue using RevenueCat. RevenueCat configuration, restoration and subscriber synchronization are unavailable in organization context, preventing store purchase restoration from combining personal and organization subscriptions.

The iOS client exposes organization plans, balances and usage for viewing, but hides organization checkout, credit purchases and Stripe management entry points while regional payment eligibility is being verified. Existing paid organizations remain usable. Web and Android organization clients retain their Stripe purchase flows. Native product availability only gates actual RevenueCat checkout, so it cannot disable Android organization Stripe checkout.

Only the owner can initiate checkout, reconcile a purchase or open the billing portal. Provider metadata contains the immutable tenant `user.id`, so asynchronous webhooks settle the correct personal or organization account without relying on a browser's selected space. Existing `user_id` columns in entitlement and subscription tables continue referencing `user.id`. The actual owner supplies the checkout contact email; the organization account has no authentication email.

## Client lifecycle

Every space has an immutable HTTP client and its own local database, generation, cursor and pending mutations. Personal database names remain compatible with existing installations. Organization databases include both authenticated user and organization IDs so account switching cannot expose another member's cached data.

Before switching, clients block new edits, flush accepted local writes, stop the previous synchronization runtime, close its connections, unload its replica, clear transient query state and reset navigation. Only then do they mount the selected space. Pending operations stay attached to their original client and database. Permission changes and revoked access stop synchronization and prevent stale pending writes from being sent elsewhere.

Profile, authentication and personal account deletion always operate on the real user's account. Organization management and billing display the selected organization's identity. Invitation discovery is available from personal context after sign-in.

People can change their display name from any space, including an organization where they are viewers. The personal account stores the canonical name; its human identities in active organizations follow that name. Existing access tokens resolve the current account name, and profile update events refresh member lists and task-owner labels on connected clients.

AI content reports are personal actions, including for viewers. The submission captures its source space, verifies current membership, reads the source content from that tenant and records the real reporting user. Organization reminders use active members' device registrations; opening a reminder verifies access before switching spaces.

## Deletion and recovery

Organization deletion immediately sets `user.deletion_requested_at`, blocks tenant access and revokes invitations and connections. The shared deletion fields track the cleanup lease and retry attempts; completion sets `deleted_at` and `deletion_completed_at`. Real-person login recovery never applies to organization rows. Cleanup stops active agents, disables scheduled work, purges the organization's Sandbox and dependency backups, clears Workspace storage and removes tenant content. Subscription cancellation and financial retention follow the existing account cleanup policy. Completion and attempt timestamps make retries idempotent and observable.

An interrupted cleanup remains unavailable and can be retried by the owner or scheduled maintenance. A member's personal account deletion removes their memberships and human identities from other organizations while preserving those organizations' content. Active organization ownership must be resolved before the personal deletion request is accepted.

Backoffice identifies each account's kind and organization owner, supports null organization emails and shows deletion progress. Authorized read-only diagnostics can inspect pending accounts' Agent, Sandbox and work-loop state while ordinary tenant access and write actions remain blocked.

## Migration and verification

`migrations/postgres/0011_organizations.sql` adds the account kind, canonical owner and deletion-completion fields to `user`, allows null emails only for organizations, creates the membership and invitation tables, adds the initiating-user audit column and grants the application role the required access. It introduces no separate organization or billing-account table and retains the existing billing foreign keys. Apply it before deploying the updated Worker and clients. Existing personal tenant IDs, files, purchased credits and synchronization history remain valid.

Verification covers organization access across unrelated users, viewer mutation rejection, invitation recipient checks, ownership transfer, revoked active connections, independent billing identities, cleanup retries and preservation of personal data. Client changes receive type checks and React diagnostics. Native purchase and Sandbox integration require device or deployed-runtime validation in addition to repository checks.
