# Choosing a board provider

Research snapshot, 2026-12-19. These are upstream documentation checks, not deployment tests or a legal clearance. [Feature 01](../features/01-core-board-and-mcp/prd.md) defines the proposed first release.

> Update, 2026-12-24: GitHub Issues is the next provider ([feature 07](../features/07-github-issues-provider/prd.md)), limited to private repositories. Kanboard is no longer planned, by decision of the project owner. Plane Community v1.5.3 was checked in its source: its public API lists and creates relations but cannot remove them, and the default limit is 60 requests per minute.

## Shortlist

| System | Evidence | Recommendation |
| --- | --- | --- |
| Embedded SQLite | SQLite dedicates its [deliverable code to the public domain](https://www.sqlite.org/copyright.html). Apache-2.0 is the intended Board package license. | Default in v0.1. No service, account or Docker. |
| Vikunja | [AGPL-3.0](https://github.com/go-vikunja/vikunja/blob/main/LICENSE), [API and authentication](https://vikunja.io/docs/api-documentation/), [webhooks](https://vikunja.io/docs/webhooks/), [native installation](https://vikunja.io/docs/installing/), [Docker Compose](https://vikunja.io/docs/full-docker-example/), [user creation CLI](https://vikunja.io/docs/cli/). | First self-hosted target in v0.1. Connect to an existing instance or provision a private local instance. Verify account bootstrap and scoped credentials on the pinned release. Webhooks are optional. |
| Kanboard | [MIT](https://kanboard.org/), [JSON-RPC examples](https://docs.kanboard.org/v1/api/examples/), [Docker Compose with SQLite](https://docs.kanboard.org/v1/admin/docker/). | Not planned (see the update above). Earlier assessment: next adapter, targeting v0.2b. Design the shared tests around its different protocol now. Verify initial credential rotation before offering automatic installation. No fixed RAM promise. |
| WeKan | [MIT](https://github.com/wekan/wekan), [Compose stack](https://github.com/wekan/wekan/blob/main/docker-compose.yml), [REST API notes](https://github.com/wekan/wekan/blob/main/docs/API/REST-API.md) flag incomplete coverage. | Candidate for v0.3, conditional on task, comment, identity, stage and checkpoint round trips. Test connection before promising installation. |
| Plane Community Edition | [AGPL-3.0 repository](https://github.com/makeplane/plane), [API](https://developers.plane.so/api-reference/introduction). | Community candidate. Verify endpoints and authentication against the self-hosted edition before listing it. |
| Taiga | [Backend MPL-2.0](https://github.com/taigaio/taiga-back), [REST API](https://docs.taiga.io/api.html), [multi-service deployment](https://docs.taiga.io/setup-production.html). | Additional candidate for teams already running Taiga. Check the other component licenses separately. Defer the larger deployment. |
| PLANKA | [Fair Use terms](https://github.com/plankanban/planka/blob/master/LICENSE.md) restrict some hosted and shared commercial uses. [Official API reference](https://docs.planka.cloud/docs/category/api-reference/) includes Swagger and Postman. | Keep outside the default installer shortlist on licensing grounds. API documentation exists. |

## How to add a provider

1. **Connection test.** Identify a tested edition and version. Verify authentication, project and column mapping, stable keys, pagination, comments, attachments by URL, dependencies, attribution and handoff across two clients. Mark native, preserved fallback and unsupported operations explicitly. Test failure paths with a limited credential.
2. **Installation test.** Separately qualify the runtime, official archive or image source, immutable version, supported platforms, account setup, local-only exposure, data paths, readiness check, restart, interrupted setup and retry. Use a disposable installation. Test that a pre-existing board and other services are untouched.
3. **Release check.** Review licenses and notices for the exact artifacts, including dependencies and any modifications, before distribution. Pull upstream services separately when requested. Do not bundle their code in Board or imply a license exemption. Publish only tested modes in the installer.

Vikunja bundles its web UI and server in one executable with SQLite support. The [upstream release archive](https://dl.vikunja.io/vikunja/) lists downloads by version and architecture. The [official native instructions](https://vikunja.io/docs/installing/) cover verification. Qualify the exact version and platform before offering it. Use an [explicit configuration](https://vikunja.io/docs/config-options/) to avoid picking up another installation. Store data separately from the executable. The service owns its database and attachments in either mode.

For Vikunja the upstream Compose example includes public-facing infrastructure. A private desktop setup needs its own tested local configuration. Verify unattended bootstrap of a fresh private instance separately from ordinary API access. A browser login or a manually issued token qualifies as a guided connection, not as automatic provisioning.
