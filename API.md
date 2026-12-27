# API v1

Paths below use /api/v1. Successful JSON responses contain data and requestId. Failures contain error.code, optional error.fields and requestId. The same identifier appears in X-Request-Id and server logs. File downloads return binary. GET /health and GET /ready are unversioned. Send JSON with Content-Type application/json. Maximum JSON size is 256 KiB.

## Example

Use the optional adapter from client/api.js when wiring the React site. It tracks simultaneous requests, clears loading state on failure, accepts an AbortSignal, and keeps the token in memory. It does not retry writes.

    const api = createEnsaClient('http://127.0.0.1:3000', {
      onLoading: count => setLoading(count > 0)
    })
    await api.login(email, password)
    const profile = await api.request('/me')
    const summary = await api.request('/dashboard')

Accounts expose a unique userCode such as EN0000 alongside the immutable UUID id. POST /users allocates a code when omitted. Administrators can supply userCode on creation or PATCH /users/:uuid to assign an unused EN number with at least four digits. Keep using UUIDs in API paths and email for sign-in.

Administrator POST /users example, substituting a unique secret at runtime.

    { "email":"manager@example.com", "password":"<unique generated password>", "name":"Manager", "role":"Management" }

Sign in as Management to POST /records/orders.

    {
      "values":{"Style":"Crew Tee","Buyer":"Example Buyer","Quantity":100},
      "status":"Sampling","due":"2027-05-01","assignees":[]
    }

PATCH /records/orders/ORD-10001 with the returned version. Omitted fields remain unchanged.

    {"version":1,"status":"In production","values":{"PO number":"PO-12"}}

## Routes

All except login and health checks require Authorization: Bearer <token>.

| Method and route | Input or purpose |
| --- | --- |
| POST /auth/login | email, password. Returns token, expires, user |
| POST /auth/logout | Revokes current session |
| POST /auth/password | currentPassword, newPassword (15–256 characters). Revokes all sessions |
| GET /me | Profile, visible catalog, fields, access levels, options and metrics |
| GET /users, POST /users | Administrator only. Buyer requires buyer. Roles listed in config/catalog.json under access |
| PATCH /users/:uuid | User Administrator can change name, email and active status. Send revision from the user list to detect concurrent edits. Disabling revokes sessions. Role and buyer scope are preserved. |
| GET /directory | Active internal staff IDs, roles and names |
| GET /dashboard | Counts grouped by module and status. past_due counts elapsed dates including closed rows |
| GET /notifications | Deadline window ±30 days excluding common terminal statuses |
| PATCH /notifications/:module/:id/read | Marks current version seen for this user |
| GET /activity | Visible module events for roles with activity permission |
| GET /records/:module | items, offset, hasMore. Optional q, status, from and to (due dates) |
| POST /records/:module | values object using exact catalog keys, optional status, due, assignees |
| GET /records/:module/:id | Detail including recent history, comments, file IDs, permitted quotes, submissions and shipmentRevisions |
| PATCH /records/:module/:id | version required. Shipment date edits require reason and remarks |
| DELETE /records/:module/:id | JSON version. Archives without deleting, restricted to authorized managers |
| POST /records/:module/:id/comments | message, optional buyerVisible. Staff notes default to internal |
| PATCH /records/:module/:id/comments/:uuid/resolve | Resolve thread entry |
| POST /records/:module/:id/files | Raw PNG, JPEG or PDF with matching content type |
| GET /records/:module/:id/files/:uuid | Authorized attachment download |
| GET /messages, POST /messages | Internal inbox and sent items. Send recipient UUID and message |
| PATCH /messages/:id/read | Recipient marks a message read |

List queries accept limit (1–100, default 30) and offset. Record detail caps history, comments and files at the latest 100 each. Use ISO dates YYYY-MM-DD and return the latest version when writing. Use numeric quantities or decimal strings. Every record requires its first catalog field. Use Order reference to link child records. Buyer and Style inherit from linked orders. Set assignees to a replacement array of QC or Merchandising UUIDs, omitted to retain assignments. Enquiries support proposePrice and up to four proposal rounds, fabrics support submissions. QC plans require orderId, assigned inspector UUID, type and due.

## Register keys

- orders, enquiries, engagements, fabrics, samples, production, materials, commercial
- buyers, factories, reception, visitors, movements, employees, decisions, rules
- attendance, factoryVisits, punches, inspections, qcPlans, qualitySettings
- portal and portalSamples project buyer-safe order and sample fields. qcSummary reads factory visits. Use /users and /activity for those special catalog entries.

User roles do not automatically grant every operation in a register. Inspect /me and handle 403. Accounts can record payments, assigned QC and merchandising staff see assigned orders, and external buyers can comment on their own portal records. The user administrator cannot read the operational registers by default.

## Error handling

400 malformed JSON, 401 invalid credentials or expired session, 403 forbidden, 404 missing or hidden row, 409 stale version or duplicate, 413 oversized body, 415 unsupported file, 422 input or workflow violation, 429 throttled, 503 temporarily unavailable. For VERSION_CONFLICT reload detail before applying edits. Show a request ID for unexpected errors, clear loading in finally, and never log passwords, tokens or complete response bodies.
