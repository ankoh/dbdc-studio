# Service pages

## The request

> I want to draft a database interface for a database service like Snowflake.
> Look at the database.com flavor of dashql first.
> i want you to adopt the general application structure, the general style from the dbdc flavor, the top-level navigation, the loader, the settings overlay, the version overlay, the light/dark theme, the slack-style nav with dark background, and white card in front.
>
> regarding the content, i want to start with a reduced version of dashql.
> database.com will be opinionated about the connections. 
> we'll have connections to the database.com service, but the user should be able to configure the service url for the connection
> in additiona we'll have the hyperdb-wasm embedded connection .
>
> the editor page should show workspaces and the console ui
> then we'll also need a shell tab.
>
> build those unmocked, with actual content
>
> but we'll also need more tabs. for those make concrete proposal what they would hold and how they would look like on mobile and desktop
>
>
> i'm more interested in "service-like" pages, like ingestions setup, admin screen, usage screen, history screen etc

## Status (2026-11-30)

Real, on the embedded Hyper and on Database.com connections:

- **Workbooks**: the sidebar of the workbooks and the connections, the console of a workbook (a tab per script, the
  editor over the results).
- **Shell**: one shell per connection.

Mocks, with the fake data of `packages/dbdc-studio-app/src/service/mock_data.ts`:

- Catalog, Ingestion, History, Compute, Usage and Admin.
- Every mock page says "Mock data" in its header.
- Two actions are real: "Open in workbook" of History and "Query in workbook" of Catalog add a script to the last
  workbook.

The rail groups the pages (`src/app/rail_pages.ts`):

- **Work**: Workbooks, Shell
- **Data**: Catalog, Ingestion
- **Operate**: History, Compute, Usage
- **Account**: Admin

A compact window (below 840px) has no rail. Its dark chrome shows Workbooks, Shell and More (`src/app/compact_chrome.tsx`).
More opens a sheet with the service pages.

## The pages

Every page is a white card with a header (title, mock badge, actions) over sections on the grey of the pane
(`src/service/service_page.tsx`).

A table becomes a list of two-line rows when its container is narrower than 600px:

- the title and the trailing columns in the first line;
- the details in the second.

Charts are plain SVG in five series colors that pass the palette validator in both color schemes (`src/styles/dbdc.css`).
They have legends and hover tooltips.

### Catalog: what is stored
- **Desktop**: three panes.
  - The databases with their schemas.
  - The objects of a schema: kind, rows, size, changed.
  - The detail of an object: its columns, a preview of 20 rows, its grants, its lineage (where the data comes from,
    who reads it), and "Query in workbook".
- **Phone**: the panes as a stack (databases, then objects, then the object) with a back link. The tabs of the detail
  are a segmented control.
- **To become real**: the catalog of the connection. The catalog of DashQL already loads it for the sidebar.
  The service still has to provide sizes, owners, grants and lineage.

### Ingestion: getting data in
- **List**:
  - Stat tiles: pipelines, rows loaded in 24h, failed pipelines, freshness lag.
  - The pipelines: state, source (S3, GCS, Azure Blob, Kafka, Salesforce CRM, file upload), target, schedule, last
    load, rows and errors of the last 24h.
- **Detail** (`/ingestion/:id`):
  - Pause/Resume and Run now.
  - A strip of the last 48 runs, colored by state, with tooltips.
  - Tabs: Runs, Files, Errors (row, column, message, raw value), Configuration (source, format, schedule, schema
    mapping).
- **New** (`/ingestion/new`), a wizard in five steps:
  1. The source, as cards.
  2. Connect: bucket and prefix, brokers and topic, or org and objects.
  3. Format: the inferred columns with editable types.
  4. Target: a new or an existing table; append, merge on a key, or replace.
  5. Schedule and a review.
- **Phone**: the steps as numbers with the name of the current one. Back and Next are pinned to the bottom, in reach
  of the thumb.
- **To become real**: an API of the pipelines, their runs, files and errors. The schema inference of a sample.

### History: what ran
- **Toolbar**: a search over the SQL and the query ids, and filters for time, user, compute, status and statement.
- **Table**: state, SQL, start, duration (a bar of queued, compiling and executing), user, compute, rows, bytes
  scanned.
- **Detail**: a sheet with the SQL, the timing, the bytes scanned and spilled, the credits, the error, "Copy SQL" and
  "Open in workbook".
  - The URL carries the open query (`?query=`), and Usage links to it.
  - The operator profile is a placeholder. The query profile view of `@akohn/dashql-react` would show it.
- **Phone**: two-line rows (state and SQL; duration, user and compute). The filters move into a sheet behind
  "Filters", which shows the count of active filters.
- **To become real**: the query history of the account. The Queries tab of the Client overlay only knows the queries
  of this app.

### Compute: where it runs
- **List**: stat tiles (pools running, queries running and queued, credits per hour), then a card per compute pool.
  - Each card: state, size, clusters, resource monitor, running and queued queries, credits per hour, the load of the
    last 24h, and a Suspend/Resume switch.
- **Detail** (`/compute/:name`):
  - A stacked area of running and queued queries.
  - A settings form: size, clusters, scaling policy, auto-suspend, statement timeout.
  - The details.
- **Phone**: one card per row, the detail as a page.
- **To become real**: an API of the compute pools and their load.

### Usage: what it costs
- **Range**: 7 days, 30 days, month to date, last month.
- **Stat tiles**: credits, share of the monthly budget, projected month end, storage, data transfer.
- **Charts**: credits per day stacked by compute pool, with the daily budget as a line; storage over time (active,
  time travel, fail-safe).
- **Tables**: the top queries by credits (linking to History), credits by user, budget alerts and their state.
- **Phone**: the tiles in two columns, the charts at full width, the tables as lists.
- **To become real**: the metering of the account and the budgets.

### Admin: who may do what
- **Sections**:
  - **Users**: roles, MFA, last login, state.
  - **Roles**: the hierarchy as a tree; the grants and the members of the selected role.
  - **Keys & clients**: key pairs, OAuth clients and tokens, with Rotate.
  - **Network policies**.
  - **Account**: region, edition, the service URL of the connections, defaults.
  - **Audit log**.
- **Desktop**: the sections as a list next to their content.
- **Phone**: the list with descriptions, drilling into one section, with a back link.
- **To become real**: an API of users, roles, grants, keys, policies and the audit log, and permissions that hide
  Admin from users without them.
