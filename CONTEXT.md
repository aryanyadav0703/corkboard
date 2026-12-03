# Corkboard — Restaurant Orders

Corkboard replaces a restaurant's paper-ticket corkboard and chalkboard menu with one live ordering system connecting managers, waiters, and the kitchen.

## Language

### Staff & Access

**Staff Member**:
A restaurant employee with an email, password, and a single Role who signs into Corkboard.
_Avoid_: User, account, employee

**Role**:
The permission tier assigned to a Staff Member — either `manager` or `waiter` — enforced on the server for every read and write.
_Avoid_: Permission level, access group

**Manager**:
A Staff Member who owns the menu (create, edit, archive, bulk-update) and can view and act on every Order in the restaurant.
_Avoid_: Admin, owner

**Waiter**:
A Staff Member who creates Orders and can view and act only on Orders where they are the Primary Waiter or a Collaborator.
_Avoid_: Server (ambiguous with backend server), host

### Menu

**Menu Item**:
A dish or drink offered by the restaurant, defined by a name, price in integer cents, availability flag, and archive state.
_Avoid_: Product, SKU, dish

**Available**:
Whether the kitchen can currently fulfill a Menu Item right now (independent of whether it is archived).
_Avoid_: In stock, active

**Archived Menu Item**:
A Menu Item removed from active ordering while preserved in historical Order Lines.
_Avoid_: Deleted item, soft-deleted item

### Orders & Lifecycle

**Order**:
A single dining ticket associated with a Table Number, owned by one Primary Waiter, progressing through a strict lifecycle from `Placed` to `Served` (or `Cancelled`).
_Avoid_: Ticket, check, bill, cart

**Table Number**:
The restaurant's identifier for the table an Order belongs to (e.g., `T1`, `12`, `Patio-4`), stored as trimmed text rather than an integer so patio and bar tables work naturally.
_Avoid_: Table ID, seat

**Primary Waiter**:
The Staff Member who created an Order and owns it by default.
_Avoid_: Owner, creator, assigned waiter

**Collaborator**:
An additional Waiter added to an Order who gains the same ability to view and update that Order as the Primary Waiter.
_Avoid_: Co-waiter, helper, watcher

**Order Line**:
A single entry on an Order referencing one Menu Item, a positive quantity, optional special instructions, a snapshot of the item's price when added, and a status (`active` or `void`).
_Avoid_: Line item, order item, dish entry

**Price Snapshot**:
The Menu Item's price in cents copied onto an Order Line at the exact moment the line is added, so later chalkboard/menu price changes never alter existing orders.
_Avoid_: Cached price, unit cost

**Open Order**:
An Order whose status is before a terminal state — specifically `Placed`, `Accepted`, `Preparing`, or `Ready` (not `Served` and not `Cancelled`).
_Avoid_: Active order (ambiguous with non-archived)

**Voided Line**:
An Order Line marked `void` with a mandatory non-empty reason while the Order is Open; excluded from the Order's running total but permanently preserved on the Order and in its Timeline.
_Avoid_: Removed line, deleted line, cancelled line

**Archived Order**:
An Order hidden from the default active queue while keeping its full lines, totals, and Timeline intact; can be restored at any time.
_Avoid_: Closed order, deleted order

### History & Alerts

**Timeline Event**:
An immutable, append-only audit entry recorded whenever an Order changes status, gains or voids a line, changes collaborators, is archived/restored, or receives a staff note.
_Avoid_: Audit log row, activity item, comment

**Order Note**:
A free-text note appended to an Order's Timeline by an authorized Staff Member; once recorded, it cannot be edited or deleted.
_Avoid_: Comment, memo

**Slow Order**:
A non-archived Order that has been open longer than the configured slow threshold (default 15 minutes) without reaching `Ready` (i.e., still in `Placed`, `Accepted`, or `Preparing`).
_Avoid_: Late order, overdue ticket, stale order

**Alert Acknowledgment**:
A timestamped action by an authorized Staff Member clearing a Slow Order from the active Alerts list until the reappearance window (default 10 minutes) elapses without the Order reaching `Ready`.
_Avoid_: Dismiss, mute, snooze
