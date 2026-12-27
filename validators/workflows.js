import { check } from '../helpers/error.js';
import { one } from '../config/db.js';
import { z } from 'zod';
const requireValue = (ok, code) => check(ok, 422, code);
export async function workflow(db, key, fields, status, due, old, data, user, parent) {
  const quotes = old?.quotes ?? [],
    revisions = old?.revisions ?? [],
    date = new Date().toISOString();
  if (data.submissions !== undefined) requireValue(key === 'fabrics', 'INVALID_SUBMISSIONS');
  if (key === 'orders' && fields['PI number']) requireValue(fields['PO number'], 'PO_REQUIRED');
  if (['orders', 'enquiries'].includes(key) && old && (old.due || null) !== (due || null)) {
    requireValue(data.reason && data.remarks, 'SHIPMENT_REASON_REQUIRED');
    revisions.unshift({
      actor: user.name,
      date,
      before: old.due,
      after: due,
      reason: data.reason,
      remarks: data.remarks,
      delayed: !!old.due && (!due || due > old.due),
    });
  }
  const enquiry = fields['Enquiry reference'];
  if (enquiry && ['orders', 'samples', 'fabrics'].includes(key)) {
    const ref = await one(
      db,
      "SELECT id FROM records WHERE module='enquiries' AND NOT archived AND id=$1 AND fields->>'Buyer'=$2 FOR SHARE",
      [enquiry, fields.Buyer],
    );
    requireValue(ref, 'INVALID_ENQUIRY');
  }
  if (key === 'enquiries') {
    const amount = fields['Price proposal'];
    if (amount && (data.proposePrice || old?.fields['Price proposal'] !== amount)) {
      requireValue(quotes.length < 4, 'FINAL_PRICE_ALREADY_PROPOSED');
      quotes.push({
        amount,
        currency: fields.Currency,
        date,
        role: user.role,
        round: ['First', 'Second', 'Third', 'Final'][quotes.length],
      });
    }
  }
  if (data.stylePrice) {
    requireValue(
      key === 'orders' && quotes.length < 4 && Number(data.stylePrice.amount) > 0,
      'INVALID_PRICE',
    );
    quotes.push({
      ...data.stylePrice,
      role: user.role,
      date,
      round: ['First', 'Second', 'Third', 'Final'][quotes.length],
    });
  }
  if (key === 'qcPlans' && fields.site != null)
    z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180)]).parse(fields.site);
  if (key === 'commercial') {
    requireValue(fields['PO number'], 'PO_REQUIRED');
    if (status === 'Paid') z.iso.date().parse(fields['Payment received']);
  }
  if (key === 'reception') {
    if (fields['Record type'] === 'Outgoing parcel' && ['Dispatched', 'Delivered'].includes(status))
      requireValue(
        fields['Department confirmation'] === 'Yes' && fields['Dispatch approval'] === 'Yes',
        'DISPATCH_APPROVAL_REQUIRED',
      );
    if (status === 'Handed over') requireValue(fields.Handover, 'HANDOVER_REQUIRED');
  }
  if (key === 'visitors' && status === 'Checked out') requireValue(fields['Exit time'], 'EXIT_REQUIRED');
  if (key === 'movements' && status === 'Checked in')
    requireValue(
      fields['Entry time'] && fields['Return verified'] === 'Yes',
      'RETURN_VERIFICATION_REQUIRED',
    );
  if (key === 'rules' && status === 'Active')
    requireValue(Number(fields['Response window hours']) > 0, 'INVALID_WINDOW');
  if (key === 'qcPlans') {
    const inspector = await one(db, "SELECT name FROM accounts WHERE id=$1 AND active AND role='QC'", [
      z.uuid().parse(fields.inspector),
    ]);
    requireValue(inspector && fields.start && fields.end && fields.start < fields.end, 'INVALID_PLAN');
    fields.name = inspector.name;
    requireValue(parent && fields.inspector && fields.type && due, 'INVALID_PLAN');
    requireValue(
      await one(
        db,
        "SELECT 1 FROM accounts a JOIN assignments s ON s.account=a.id WHERE a.active AND a.role='QC' AND a.id=$1 AND s.record=$2",
        [z.uuid().parse(fields.inspector), parent],
      ),
      'INVALID_INSPECTOR',
    );
  }
  if (fields.planId) {
    requireValue(
      await one(
        db,
        "SELECT 1 FROM records WHERE module='qcPlans' AND NOT archived AND id=$1 AND parent=$2 AND fields->>'type'=$3 AND (fields->>'inspector'=$4 OR $5) AND status='Scheduled' FOR SHARE",
        [fields.planId, parent, fields['Inspection type'], user.id, user.role === 'QC Manager'],
      ),
      'INVALID_PLAN',
    );
  }
  if (['factoryVisits', 'punches'].includes(key)) {
    for (const [field, max] of [
      ['Latitude', 90],
      ['Longitude', 180],
    ]) {
      const value = fields[field];
      if (value !== undefined)
        requireValue(value !== '' && Math.abs(Number(value)) <= max, 'INVALID_GPS');
    }
  }
  return { quotes, revisions, submissions: data.submissions ?? old?.submissions ?? [] };
}
