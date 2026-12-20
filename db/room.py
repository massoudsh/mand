import hashlib
import json
from datetime import datetime, timezone

# Synthetic default guardrails for the demo policy. They are not tuned partner thresholds.
DEFAULT_POLICY = {
    'budgetIrr': 850_000_000,
    'minRoi': 2.0,
    'minUplift': 0.1,
    'maxIncentiveIrr': 50_000_000,
    'holdoutProtection': True,
}
POLICY_KEYS = ('budgetIrr', 'minRoi', 'minUplift', 'maxIncentiveIrr')
ACTIONS = ('approve', 'reject', 'defer', 'execute', 'withdraw')


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def ensure_policy(db, read_only=False):
    row = db.execute('SELECT data, version, updated_at, updated_by FROM policy WHERE id=1').fetchone()
    if not row:
        if read_only:
            return {**DEFAULT_POLICY, 'version': 1}
        db.execute('INSERT INTO policy VALUES (1, ?, 1, ?, ?)',
                   (json.dumps(DEFAULT_POLICY), now_iso(), 'system'))
        row = db.execute('SELECT data, version, updated_at, updated_by FROM policy WHERE id=1').fetchone()
    stored = {**DEFAULT_POLICY, **json.loads(row['data']), 'holdoutProtection': True}
    stored.update(version=row['version'], updatedAt=row['updated_at'], updatedBy=row['updated_by'])
    return stored


def digest_of(payload):
    canonical = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(',', ':'))
    return hashlib.sha256(canonical.encode('utf-8')).hexdigest()


def replay(db, key, actor, operation, digest):
    row = db.execute('SELECT * FROM decision_requests WHERE key=?', (key,)).fetchone()
    if not row:
        return None
    if row['actor'] != actor or row['operation'] != operation or row['digest'] != digest:
        return {'status': 409, 'code': 'idempotency_conflict'}
    return {'status': 200, 'body': json.loads(row['response'])}


def remember(db, key, actor, operation, digest, body):
    db.execute('INSERT INTO decision_requests VALUES (?,?,?,?,?)',
               (key, actor, operation, digest, json.dumps(body)))


def record_event(db, decision_id, actor, event, detail, timestamp):
    db.execute('INSERT INTO decision_events(decision_id,actor,event,detail,timestamp) VALUES (?,?,?,?,?)',
               (decision_id, actor, event, detail, timestamp))


def committed_cost(db):
    return db.execute("SELECT coalesce(sum(reserved_cost),0) FROM decision_actions WHERE state IN ('approved','executed')").fetchone()[0]


def eligibility(decision, policy, committed):
    if decision.get('status') != 'recommended':
        return 'not_recommended'
    if decision.get('upliftScore', 0) < policy['minUplift']:
        return 'below_min_uplift'
    incentive = decision.get('incentive', 0)
    if incentive <= 0 or decision.get('expectedValue', 0) / incentive < policy['minRoi']:
        return 'below_min_roi'
    if incentive > policy['maxIncentiveIrr']:
        return 'incentive_cap_exceeded'
    if committed + incentive > policy['budgetIrr']:
        return 'budget_exceeded'
    return None


def snapshot(db):
    policy = ensure_policy(db)
    actions = {}
    for row in db.execute('SELECT * FROM decision_actions'):
        actions[row['decision_id']] = {
            'state': row['state'], 'reason': row['reason'], 'actor': row['actor'],
            'updatedAt': row['updated_at'], 'reservedCost': row['reserved_cost'], 'receipt': row['receipt'],
        }
    committed = committed_cost(db)
    decisions = []
    for row in db.execute('SELECT data FROM decisions ORDER BY id'):
        item = json.loads(row['data'])
        item['blocked'] = eligibility(item, policy, committed)
        decisions.append(item)
    events = [dict(row) for row in db.execute(
        'SELECT id, decision_id AS decisionId, actor, event, detail, timestamp FROM decision_events ORDER BY id DESC LIMIT 20')]
    return {'policy': policy, 'decisions': decisions, 'actions': actions,
            'committed': committed, 'remaining': max(0, policy['budgetIrr'] - committed), 'events': events}


def preview_policy(db, args):
    current = ensure_policy(db, read_only=True)
    if args['expectedVersion'] != current['version']:
        return {'status': 409, 'code': 'policy_conflict'}
    proposed = args['policy']
    committed = committed_cost(db)
    remaining = max(0, proposed['budgetIrr'] - committed)
    rows, candidates = [], []
    for row in db.execute('''SELECT d.data FROM decisions d LEFT JOIN decision_actions a
        ON a.decision_id=d.id WHERE a.state IS NULL OR a.state IN ('pending','deferred') ORDER BY d.id'''):
        item = json.loads(row['data'])
        before, after = (eligibility(item, policy, committed) for policy in (current, proposed))
        label = {'id': item['id'], 'name': item['name']}
        rows.append({**label, 'before': before, 'after': after})
        cost, value = item['incentive'], item['expectedValue']
        if after is None and value > cost:
            candidates.append({**label, 'costIrr': cost, 'netValueIrr': value - cost})
    selected, spent = [], 0
    for item in sorted(candidates, key=lambda x: (-x['netValueIrr'], x['costIrr'], x['id'])):
        if spent + item['costIrr'] <= remaining:
            selected.append(item)
            spent += item['costIrr']
    return {'status': 200, 'body': {'version': current['version'], 'committedIrr': committed,
        'remainingIrr': remaining, 'canSave': proposed['budgetIrr'] >= committed,
        'eligibleBefore': sum(row['before'] is None for row in rows),
        'eligibleAfter': sum(row['after'] is None for row in rows),
        'changes': [row for row in rows if row['before'] != row['after']],
        'plan': {'selected': selected, 'costIrr': spent,
                 'netValueIrr': sum(item['netValueIrr'] for item in selected)}}}


def act(db, args):
    policy = ensure_policy(db)
    decision_id, action, actor, key = args['decisionId'], args['action'], args['actor'], args['key']
    reason = args.get('reason') or None
    if action not in ACTIONS:
        return {'status': 400, 'code': 'invalid_action'}
    operation = 'decision:' + decision_id
    digest = digest_of({'decisionId': decision_id, 'action': action, 'reason': reason})
    previous = replay(db, key, actor, operation, digest)
    if previous:
        return previous
    row = db.execute('SELECT data FROM decisions WHERE id=?', (decision_id,)).fetchone()
    if not row:
        return {'status': 404, 'code': 'decision_not_found'}
    decision = json.loads(row['data'])
    current = db.execute('SELECT * FROM decision_actions WHERE decision_id=?', (decision_id,)).fetchone()
    state = current['state'] if current else 'pending'
    timestamp = now_iso()
    if action == 'approve':
        if state in ('approved', 'executed', 'rejected'):
            code = {'approved': 'decision_already_approved', 'executed': 'decision_already_executed',
                    'rejected': 'decision_rejected'}[state]
            return {'status': 409, 'code': code}
        blocked = eligibility(decision, policy, committed_cost(db))
        if blocked:
            return {'status': 422, 'code': blocked}
        cost = int(decision['incentive'])
        db.execute('''INSERT INTO decision_actions(decision_id,state,reason,actor,updated_at,reserved_cost,receipt)
            VALUES (?,?,?,?,?,?,NULL)
            ON CONFLICT(decision_id) DO UPDATE SET state=excluded.state, reason=excluded.reason, actor=excluded.actor,
            updated_at=excluded.updated_at, reserved_cost=excluded.reserved_cost, receipt=NULL''',
                   (decision_id, 'approved', reason, actor, timestamp, cost))
        record_event(db, decision_id, actor, 'approved', reason or '', timestamp)
        result = {'decisionId': decision_id, 'workflowState': 'approved', 'reservedCost': cost}
    elif action == 'reject':
        if state in ('approved', 'executed', 'rejected'):
            code = {'approved': 'decision_already_approved', 'executed': 'decision_already_executed',
                    'rejected': 'decision_already_rejected'}[state]
            return {'status': 409, 'code': code}
        db.execute('''INSERT INTO decision_actions(decision_id,state,reason,actor,updated_at,reserved_cost,receipt)
            VALUES (?,?,?,?,?,0,NULL)
            ON CONFLICT(decision_id) DO UPDATE SET state=excluded.state, reason=excluded.reason, actor=excluded.actor,
            updated_at=excluded.updated_at, reserved_cost=0, receipt=NULL''',
                   (decision_id, 'rejected', reason, actor, timestamp))
        record_event(db, decision_id, actor, 'rejected', reason or '', timestamp)
        result = {'decisionId': decision_id, 'workflowState': 'rejected', 'reservedCost': 0}
    elif action == 'defer':
        if state != 'pending':
            return {'status': 409, 'code': 'decision_not_pending'}
        db.execute('INSERT INTO decision_actions VALUES (?,?,?,?,?,0,NULL)',
                   (decision_id, 'deferred', reason, actor, timestamp))
        record_event(db, decision_id, actor, 'deferred', reason or '', timestamp)
        result = {'decisionId': decision_id, 'workflowState': 'deferred', 'reservedCost': 0}
    elif action == 'withdraw':
        if not reason:
            return {'status': 400, 'code': 'withdraw_reason_required'}
        if state != 'approved':
            return {'status': 409, 'code': 'decision_not_approved'}
        db.execute("UPDATE decision_actions SET state='deferred', reason=?, actor=?, updated_at=?, reserved_cost=0 WHERE decision_id=?",
                   (reason, actor, timestamp, decision_id))
        record_event(db, decision_id, actor, 'approval_withdrawn', reason, timestamp)
        result = {'decisionId': decision_id, 'workflowState': 'deferred',
                  'reservedCost': 0, 'releasedCost': current['reserved_cost']}
    else:  # execute
        if state in ('pending', 'deferred'):
            return {'status': 409, 'code': 'decision_not_approved'}
        if state == 'rejected':
            return {'status': 409, 'code': 'decision_rejected'}
        if state == 'executed':
            return {'status': 409, 'code': 'decision_already_executed'}
        receipt = 'simulation-' + hashlib.sha256((decision_id + ':' + key).encode('utf-8')).hexdigest()[:24]
        db.execute("UPDATE decision_actions SET state='executed', receipt=?, updated_at=?, reason=coalesce(?, reason) WHERE decision_id=?",
                   (receipt, timestamp, reason, decision_id))
        record_event(db, decision_id, actor, 'executed', receipt, timestamp)
        result = {'decisionId': decision_id, 'workflowState': 'executed',
                  'reservedCost': current['reserved_cost'], 'receipt': receipt}
    body = {'result': result}
    remember(db, key, actor, operation, digest, body)
    return {'status': 200, 'body': body}


def update_policy(db, args):
    current = ensure_policy(db)
    actor, key, expected, policy = args['actor'], args['key'], args['expectedVersion'], args['policy']
    digest = digest_of({'expectedVersion': expected, 'policy': policy})
    previous = replay(db, key, actor, 'policy', digest)
    if previous:
        return previous
    if expected != current['version']:
        return {'status': 409, 'code': 'policy_conflict'}
    if policy['budgetIrr'] < committed_cost(db):
        return {'status': 422, 'code': 'budget_below_committed'}
    stored = {name: policy[name] for name in POLICY_KEYS}
    stored['holdoutProtection'] = True
    version = current['version'] + 1
    timestamp = now_iso()
    db.execute('UPDATE policy SET data=?, version=?, updated_at=?, updated_by=? WHERE id=1',
               (json.dumps(stored), version, timestamp, actor))
    summary = {'version': version, **{name: stored[name] for name in POLICY_KEYS}}
    record_event(db, 'policy', actor, 'policy_updated', json.dumps(summary), timestamp)
    body = {'result': {'policy': {**stored, 'version': version, 'updatedAt': timestamp, 'updatedBy': actor}}}
    remember(db, key, actor, 'policy', digest, body)
    return {'status': 200, 'body': body}


def execute(db, action, args):
    if action == 'policy_preview':
        return preview_policy(db, args)
    if action == 'room_snapshot':
        return snapshot(db)
    if action == 'decision_act':
        return act(db, args)
    if action == 'policy_update':
        return update_policy(db, args)
    raise ValueError('Unknown decision room operation')
