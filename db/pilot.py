import json
import math
import secrets

DAY = 86400
WINDOW = 14 * DAY
DELAY = 2 * DAY
CAP = 2
MAX_ENROLLMENTS = 500


def policy(db, tenant, customer, now):
    consent = db.execute("""SELECT payload FROM pilot_events WHERE tenant=? AND customer=?
        AND type='consent' AND occurred<=? ORDER BY occurred DESC, received DESC, rowid DESC LIMIT 1""",
        (tenant, customer, now)).fetchone()
    if not consent or not json.loads(consent[0])['allowed']:
        return 'no_consent'
    if json.loads(consent[0])['dnd']:
        return 'do_not_disturb'
    count = db.execute('SELECT count(*) FROM pilot_contacts WHERE tenant=? AND customer=? AND occurred>? AND occurred<=?',
                       (tenant, customer, now - 7 * DAY, now)).fetchone()[0]
    if count >= CAP:
        return 'frequency_cap'
    hour = ((now + 12600) // 3600) % 24  # Pilot uses Iran standard time (UTC+03:30).
    return 'quiet_hours' if hour >= 21 or hour < 8 else None


def profile(db, tenant, customer, now):
    timeline = db.execute('''SELECT id,type,occurred,payload FROM pilot_events WHERE tenant=? AND customer=?
        AND occurred<=? ORDER BY occurred DESC, received DESC, rowid DESC LIMIT 50''', (tenant, customer, now)).fetchall()
    purchase = db.execute("""SELECT max(occurred) FROM pilot_events WHERE tenant=? AND customer=?
        AND type='purchase' AND occurred<=?""", (tenant, customer, now)).fetchone()[0]
    orders = db.execute("""SELECT count(*), coalesce(sum(CAST(json_extract(payload,'$.orderValue') AS INTEGER)),0),
        coalesce(sum(CAST(json_extract(payload,'$.margin') AS INTEGER)),0) FROM pilot_events
        WHERE tenant=? AND customer=? AND type='purchase' AND occurred>? AND occurred<=?""",
        (tenant, customer, now - 365 * DAY, now)).fetchone()
    refunds = db.execute("""SELECT coalesce(sum(CAST(json_extract(payload,'$.orderValue') AS INTEGER)),0),
        coalesce(sum(CAST(json_extract(payload,'$.margin') AS INTEGER)),0) FROM pilot_events
        WHERE tenant=? AND customer=? AND type='refund' AND occurred>? AND occurred<=?""",
        (tenant, customer, now - 365 * DAY, now)).fetchone()
    days = (now - purchase) // DAY if purchase is not None else None
    count, value, margin = orders
    gross = max(0, value - refunds[0])
    return {'customerId': customer, 'recencyDays': days, 'annualFrequency': count, 'annualMonetary': gross,
            'averageMargin': max(0, (margin - refunds[1]) // count) if count else 0,
            'rfm': {'recency': 1 if days is None else 5 - sum(days > x for x in (7, 14, 30, 60)),
                    'frequency': 1 + sum(count > x for x in (3, 6, 10, 15)),
                    'monetary': 1 + sum(gross > x for x in (10_000_000, 25_000_000, 50_000_000, 75_000_000))},
            'timeline': [{'id': row['id'], 'type': row['type'], 'occurredAt': row['occurred'],
                          **json.loads(row['payload'])} for row in timeline]}


def ingest(db, tenant, now, event):
    event_id, customer, kind, occurred = (event[k] for k in ('id', 'customerId', 'type', 'occurredAt'))
    payload = json.dumps(event['data'], sort_keys=True)
    old = db.execute('SELECT customer,type,occurred,payload FROM pilot_events WHERE tenant=? AND id=?', (tenant, event_id)).fetchone()
    if old:
        return {'duplicate': True} if tuple(old) == (customer, kind, occurred, payload) else {'code': 'event_conflict', 'status': 409}
    if kind == 'winback_requested' and not db.execute('SELECT 1 FROM pilot_enrollment WHERE tenant=? AND customer=?', (tenant, customer)).fetchone():
        if db.execute('SELECT count(*) FROM pilot_enrollment WHERE tenant=?', (tenant,)).fetchone()[0] >= MAX_ENROLLMENTS:
            return {'code': 'pilot_cohort_full', 'status': 409}
        arm = 'treatment' if secrets.randbelow(2) else 'holdout'
        db.execute('''INSERT INTO pilot_enrollment(tenant,customer,arm,enrolled,ends,due,state)
            VALUES(?,?,?,?,?,?,?)''', (tenant, customer, arm, now, now + WINDOW, now + DELAY,
                                        'scheduled' if arm == 'treatment' else 'holdout'))
    db.execute('INSERT INTO pilot_events VALUES(?,?,?,?,?,?,?)', (tenant, event_id, customer, kind, occurred, now, payload))
    if kind == 'purchase':
        db.execute("""UPDATE pilot_enrollment SET state='cancelled',reason='purchased',acted=?
            WHERE tenant=? AND customer=? AND state='scheduled' AND enrolled<=?""", (now, tenant, customer, occurred))
    if kind == 'contact':
        db.execute('INSERT INTO pilot_contacts VALUES(?,?,?,?)', (tenant, customer, 'external:' + event_id, occurred))
    return {'duplicate': False}


# Fixed scenario assumptions, not estimated treatment effects. Costs include delivery.
OFFERS = [('reminder', 10_000, 300), ('loyalty_bonus', 100_000, 800), ('cashback', 300_000, 1500)]


def allocate(candidates, budget, by_ratio=False):
    def key(candidate):
        customer, offer, cost, net = candidate
        return (-(net / cost if by_ratio else net), customer, offer)
    selected = {}
    for customer, offer, cost, net in sorted(candidates, key=key):
        if customer not in selected and net > 0 and cost <= budget:
            selected[customer] = (offer, cost, net)
            budget -= cost
    return selected


def update(db, tenant, customer, state, reason, now, offer=None, cost=0, baseline=0):
    db.execute('''UPDATE pilot_enrollment SET state=?,reason=?,offer=?,cost=?,acted=?,baseline_net=?
        WHERE tenant=? AND customer=?''', (state, reason, offer, cost, now, baseline, tenant, customer))


def tick(db, tenant, now, budget):
    rows = db.execute("SELECT * FROM pilot_enrollment WHERE tenant=? AND state='scheduled' AND due<=? ORDER BY due,customer", (tenant, now)).fetchall()
    candidates = []
    eligible = []
    for row in rows:
        customer = row['customer']
        if now >= row['ends']:
            update(db, tenant, customer, 'blocked', 'window_closed', now)
            continue
        reason = policy(db, tenant, customer, now)
        if reason == 'quiet_hours':
            db.execute('UPDATE pilot_enrollment SET due=? WHERE tenant=? AND customer=?', (now + 3600, tenant, customer))
        elif reason:
            update(db, tenant, customer, 'blocked', reason, now)
        else:
            eligible.append(customer)
            margin = profile(db, tenant, customer, now)['averageMargin']
            candidates.extend((customer, offer, cost, margin * lift // 10000 - cost) for offer, cost, lift in OFFERS)
    spent = db.execute('SELECT coalesce(sum(cost),0) FROM pilot_enrollment WHERE tenant=?', (tenant,)).fetchone()[0]
    available = max(0, budget - spent)
    selected = allocate(candidates, available)
    baseline = allocate(candidates, available, by_ratio=True)
    positive = {customer for customer, _, _, net in candidates if net > 0}
    for customer in eligible:
        base = baseline.get(customer, (None, 0, 0))[2]
        if customer not in selected:
            reason = 'budget' if customer in positive else 'no_positive_margin'
            update(db, tenant, customer, 'blocked', reason, now, baseline=base)
            continue
        offer, cost, net = selected[customer]
        update(db, tenant, customer, 'would_send', 'shadow_only', now, offer, cost, base)
        db.execute('UPDATE pilot_enrollment SET modeled_net=? WHERE tenant=? AND customer=?', (net, tenant, customer))
        db.execute('INSERT INTO pilot_contacts VALUES(?,?,?,?)', (tenant, customer, 'shadow:winback', now))
    return {'wouldSend': len(selected)}


def report(db, tenant, now, budget):
    cohort = db.execute('SELECT * FROM pilot_enrollment WHERE tenant=? ORDER BY enrolled,customer', (tenant,)).fetchall()
    groups = {'treatment': [], 'holdout': []}
    journal = []
    states = {}
    for row in cohort:
        customer, state = row['customer'], row['state']
        states[state] = states.get(state, 0) + 1
        journal.append({'customerId': customer, 'arm': row['arm'], 'state': state, 'reason': row['reason'],
                        'offer': row['offer'], 'dueAt': row['due'], 'actedAt': row['acted'], 'modeledCost': row['cost']})
        if row['ends'] > now:
            continue
        margin = db.execute("""SELECT coalesce(sum(CASE type WHEN 'purchase' THEN 1 ELSE -1 END *
            CAST(json_extract(payload,'$.margin') AS INTEGER)),0) FROM pilot_events WHERE tenant=? AND customer=?
            AND type IN ('purchase','refund') AND occurred>=? AND occurred<? AND received<=?""",
            (tenant, customer, row['enrolled'], row['ends'], now)).fetchone()[0]
        groups[row['arm']].append(margin)
    stats = {}
    for arm, values in groups.items():
        n = len(values)
        mean = sum(values) / n if n else None
        variance = sum((x - mean) ** 2 for x in values) / (n - 1) if n > 1 else None
        stats[arm] = {'mature': n, 'assigned': sum(row['arm'] == arm for row in cohort), 'meanMargin': mean, 'variance': variance}
    t, c = stats['treatment'], stats['holdout']
    difference = t['meanMargin'] - c['meanMargin'] if t['mature'] and c['mature'] else None
    interval = None
    if min(t['mature'], c['mature']) >= 30 and (t['variance'] or c['variance']):
        half_width = 1.96 * math.sqrt(t['variance'] / t['mature'] + c['variance'] / c['mature'])
        interval = [difference - half_width, difference + half_width]
    return {'mode': 'shadow', 'outcomeWindowDays': WINDOW // DAY, 'arms': stats, 'observedDifference': difference,
            'observedDifference95CI': interval, 'measuredIncrementalProfit': None, 'states': states, 'budget': budget,
            'modeledSpend': sum(row['cost'] for row in cohort), 'modeledNet': sum(row['modeled_net'] for row in cohort),
            'baselineModeledNet': sum(row['baseline_net'] for row in cohort), 'recentJourneys': journal[-25:][::-1]}


def execute(db, action, args):
    tenant, now = args['tenant'], args['now']
    if action == 'pilot_ingest':
        return ingest(db, tenant, now, args['event'])
    if action == 'pilot_profile':
        result = profile(db, tenant, args['customerId'], now)
        return result if result['timeline'] else {'code': 'customer_not_found', 'status': 404}
    if action == 'pilot_tick':
        return tick(db, tenant, now, args['budget'])
    if action == 'pilot_report':
        return report(db, tenant, now, args['budget'])
    raise ValueError('Unknown pilot operation')
