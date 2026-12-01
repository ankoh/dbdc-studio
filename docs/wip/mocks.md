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

Mocks, with the fake data of `packages/dbdc-studio-app/src/service/mock_data.ts`, `catalog/catalog_data.ts` and
`byol/byol_data.ts`:

- Catalog, Ingestion, BYOL, History, My usage, and the admin pages Account usage, Users and roles, Account.
- Every mock page says "Mock data" in its header.
- Two actions are real: "Open in workbook" of History and "Query in workbook" of Catalog add a script to the last
  workbook.

The rail groups the pages (`src/app/rail_pages.ts`):

- **Work**: Workbooks, Shell
- **Data**: Catalog, Ingestion, BYOL
- **Activity**: History, My usage, the signed-in user's own
- **Admin**: Account usage, Users and roles, Account. The group sits at the bottom of the rail; the wide rail and the
  drawer title it "Admin".

A compact window (below 840px) has no rail. Its dark chrome (`src/app/compact_chrome.tsx`) has the menu button at
the top left, then Workbooks and Shell, then the overlays of the stripe. The menu opens a drawer from the left
(`src/app/app_drawer.tsx`) with every page; on a workbook the workbench follows below the pages.

The dark theme follows the dark page of DashQL (`../dashql/docs/design/app_theme.md`): a page paints
`--page_background`, a shade over the gradient of the chrome, and its panes shade it with `--color_bg_pane` and
`--color_bg_pane_subtle`, so the gradient runs through the whole card. The panes are the white and the grey of the light
page. `--color_bg_card` is left to what sits on the page as a card: the sections and tiles of the service pages, tables,
menus and dialogs. The editor of the console takes the background of its pane (`--code_bg: transparent`).

## The model of the service

Database.com is serverless. A query costs instance seconds, the seconds of the instances that ran it. A user has a
limit of instance seconds per window of five hours; the window starts with the first query after the last window
ended, like the limits of Claude. A query that the edge answers costs instance seconds that are free: they don't count
toward the window, so the usage of a window can go past the limit with them. There is no compute to size or to pick.

History and My usage show the queries and the windows of the signed-in user, who queries through several apps: Slack
App 1, Slack App 2, Tableau, Database.com Studio, Custom App 1 and Custom App 2. Account usage shows every user of the
account, for the admins.

Identifiers are lowercase, as Postgres folds them; the names in the catalog use the font of the text, only the types
and the values of a preview are monospaced.

## The pages

Every page is a white card with a header (title, mock badge, actions, optionally tabs of the parts of the page) over
sections on the backdrop of the pane (`src/service/service_page.tsx`).

A table becomes a list of two-line rows when its container is narrower than 600px:

- the title and the trailing columns in the first line;
- the details in the second.

On a phone (below 840px) the header keeps its actions at the end of the line of the title and the description to two
lines; the stat tiles are one row that scrolls sideways, the next tile peeking in; a list of labels and values puts the
label above its value.

Charts are plain SVG in five series colors that pass the palette validator in both color schemes (`src/styles/dbdc.css`).
They have legends and hover tooltips.

### Catalog: what is stored
Two parts as tabs, Objects and Indexes.

- **Objects**, two panes on a desktop: the stores on the left, a schema or an object in the main pane. The URL names
  the schema (`?schema=lakehouse.sales`) or the object (`?object=lakehouse.sales.orders`), without either a desktop
  shows `lakehouse.sales`.
  - The stores with their databases and schemas: the **Lakehouse** (analytical tables), **Serverless Postgres** (the
    OLTP tables of the apps, e.g. `shop_app`) and **Your lakes** (the federated tables of BYOL). The search sits above
    them; it keeps the schemas with matching objects and lists the matches below their schema.
  - A schema: its objects as a table across the pane with kind (and its icon), rows, owner, changed and comment.
    Kinds: table, view, materialized view, property graph, federated table.
  - An object: the database and the schema above its name, its facts in a row (rows, store, owner, changed), "Query in
    workbook", and tabs: its columns, its indexes, a preview of 20 rows, its grants (to roles and to users directly).
    A federated table links to its BYOL connection.
  - A **property graph** (SQL/PGQ, `lakehouse.sales.commerce_graph`) shows a diagram of its labels and edges, its
    vertex and edge tables, and starts a `GRAPH_TABLE` query in a workbook.
- **Indexes** (`/catalog/indexes`): lookup (by value, as the `KEY_VALUE_INDEX` of Snowflake), keyword (full-text,
    BM25) and vector (HNSW) indexes. Their kind says what they serve, not how they are stored.
  - The list: stat tiles (building, behind their table, unused), the kind, table, columns, state, a sparkline of the
    scans of 14 days and the size; an index without a scan says "Unused", as `pg_stat_user_indexes` would tell.
  - The detail (`/catalog/indexes/:name`): state, entries, size, scans; the progress of a build or of the rows that
    wait; the definition with its `CREATE INDEX`; the scans per day. A keyword index adds its fields with their
    boosts and its top terms (as Elasticsearch shows an index), a vector index the embedding model, dimensions, distance,
    the recall at 10 and the latency, and the nodes per layer of its HNSW graph (as Pinecone shows an index). An
    unused lookup index says what it costs.
- **Phone**: the stores, a schema and an object one at a time, with a link back up above the title; the back of the
  browser goes up too. The facts of an object are two columns.
- **To become real**: the catalog of the connection, the catalog of DashQL already loads it for the sidebar. The
  service still has to provide owners, grants, the indexes with their statistics and the property graphs.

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

### BYOL: bring your own lake
The labels follow the zero copy federation of Data Cloud.

- **List**: stat tiles (connections, tables, read in 7 days, connections that need attention) and the connections:
  connector, method, catalog, tables and state. The two methods are explained where a new connection picks one:
  - **File Federation**, the recommended way: Database.com reads the Iceberg and Delta files of the lake through its
    catalog. Databricks (Unity Catalog), Snowflake (Snowflake Open Catalog), Microsoft Fabric OneLake (beta).
  - **Query Federation**: the warehouse of the lake runs the queries. Snowflake, Databricks, Google BigQuery, Amazon
    Redshift.
- **Detail** (`/byol/:id`): the connection (Storage Type, Connection Details, authentication), its database in the
  catalog, and the tables of the lake with format, rows, files, snapshot and where they are in the catalog.
- **New connection**: a sheet with File Federation first, then the settings of the chosen connector.
- **To become real**: the federation of the service and its connections. The labels of the Data Cloud setup screens
  were not checked against the product, only against its documentation.

### History: what the user ran
- **Toolbar**: a search over the SQL and the query ids, and filters for time, app, instance seconds (counted or at the
  edge), status and statement.
- **Table**: state, SQL, start, duration (a bar of queued, compiling and executing), the app, the instance seconds
  with a bar relative to the largest query of the list (grey and marked "Edge" when free), rows, bytes scanned.
- **Detail**: a sheet with the SQL, the timing, the app and its client (e.g. the driver), the instances and the instance
  seconds, the window it counted toward, the bytes scanned and spilled, the error, "Copy SQL" and "Open in workbook".
  - The URL carries the open query (`?query=`), and Usage links to it.
  - The operator profile is a placeholder. The query profile view of `@akohn/dashql-react` would show it.
- **Phone**: two-line rows (state and SQL; duration, app and instance seconds). The filters move into a sheet behind
  "Filters", which shows the count of active filters.
- **To become real**: the query history of the user across the apps, with the client of every query. The Queries tab
  of the Client overlay only knows the queries of this app.

### My usage: the instance seconds of the signed-in user
- The title and the description say that it is the user's own usage, not the account's; a button leads to Account
  usage.
- **Current window**: two bars. The counted seconds as a meter whose track ends at the limit, with the share and what
  is left, in one color: a window at the limit says so in its text. The free seconds at the edge in a bar
  of their own without a limit, in the scale of the limit, which grows when the edge goes past it.
- **Stat tiles**: what is left in the window and when it resets, the counted seconds of 7 days with the windows at the
  limit, the edge seconds of 7 days.
- **The last 5 windows**: the windows follow each other, one starts where the last one ended. A list with a meter per
  window against the limit with its counted seconds and share, the bar of its edge seconds below it in the same scale. The open
  window is marked, a run of idle windows is one quiet row.
- **Days of the last 30 days**: the counted and the edge seconds per day as two lines.
- **Tables**: the open window by app (queries, counted, edge), and its top queries by instance seconds, linking to
  History.
- **Phone**: the two bars of the window stack, the bar of a window moves below its label and figures.
- **To become real**: the metering of the instance seconds per user, the windows and the limit.

### Admin: the account
Three pages in the Admin group of the rail.

- **Account usage**: the instance seconds of every user. Stat tiles (counted and edge of 30 days, open windows, windows
  at the limit in 7 days), the open window of every user as the meters of My usage, the days of 30 days, and the
  users and the apps by their counted seconds.
- **Users and roles**: two tabs. Users: roles, MFA, last login, state. Roles: the roles as a list; the grants and the
  members of the selected role.
- **Account**: region, edition, the service URL of the connections, time zone, time travel, and the usage limit.
- **To become real**: the metering of all users, an API of users, roles and grants, and permissions that hide the
  admin pages from users without them.
