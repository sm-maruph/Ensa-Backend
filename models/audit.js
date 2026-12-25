export function audit(db, user, action, module, target, version, changes = []) {
  return db.query(
    'INSERT INTO events(actor,role,action,module,target,version,changes) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [user.id, user.role, action, module, target, version, JSON.stringify(changes)],
  );
}
