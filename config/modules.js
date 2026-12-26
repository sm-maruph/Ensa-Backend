import data from './catalog.json' with { type: 'json' };
export const { access, masks, catalog, entryPoints, optionFields, metrics } = data;
export const admin = 'User Administrator';
const extra = (title, prefix, fields, statuses) => ({
  title,
  prefix,
  fields: fields.split('|'),
  statuses: statuses.split('|'),
  due: 'Date',
});
Object.assign(catalog, {
  qcPlans: extra(
    'Inspection plans',
    'PLN',
    'orderId|name|inspector|factory|start|end|priority|type|remarks|site',
    'Scheduled|Completed|Cancelled',
  ),
  punches: extra(
    'QC location punches',
    'PCH',
    'Factory|Date|Latitude|Longitude|Time|Remarks',
    'Checked in|Checked out',
  ),
  attendance: extra(
    'Employee attendance',
    'ATT',
    'Employee ID|Name|Date|Check in|Check out|Location|Remarks',
    'Present|Absent|Late|On leave',
  ),
  factoryVisits: extra(
    'QC factory visits',
    'VST',
    'Factory|Date|Check in|Check out|Latitude|Longitude|Gate GPS|Order reference|Remarks',
    'Planned|Checked in|Completed|Cancelled',
  ),
  inspections: extra(
    'Quality inspections',
    'INS',
    'Style|Order reference|Factory|Inspection type|Inspected quantity|Defects|Major defects|Minor defects|Critical defects|AQL result|Inspection result|Checklist|Remarks',
    'Pending|Passed|Rework required|Failed',
  ),
  qualitySettings: extra(
    'Quality standards',
    'STD',
    'Name|Thresholds|Checklist|Remarks',
    'Active|Inactive',
  ),
});
catalog.production.fields.push('planId');
catalog.inspections.fields.push('planId');
for (const role of ['Management', 'Executive Director', 'QC Manager', 'QC']) {
  access[role].qcPlans = role === 'QC Manager' ? 'edit' : 'view';
  access[role].punches = role === 'QC' ? 'edit' : 'view';
}
access.Administration.attendance = 'edit';
access.QC.inspections = 'edit';
access.QC.qualitySettings = 'view';
access['QC Manager'].inspections = 'edit';
access['QC Manager'].qualitySettings = 'edit';
for (const role of ['Management', 'Executive Director']) access[role].inspections = 'view';
export const aliases = { portal: 'orders', portalSamples: 'samples', qcSummary: 'factoryVisits' };
export function definition(user, key) {
  if (!Object.hasOwn(access, user.role) || !Object.hasOwn(user.permissions ?? access[user.role], key)) return;
  const module = aliases[key] ?? key;
  const config = catalog[module];
  const mask = masks[user.role]?.[key];
  return {
    ...config,
    icon: undefined,
    module,
    key,
    fields: mask ?? config.fields,
    level: (user.permissions ?? access[user.role])[key],
    masked: !!mask,
  };
}
export function modules(user) {
  return Object.keys(user.permissions ?? access[user.role]).map((k) => definition(user, k));
}
