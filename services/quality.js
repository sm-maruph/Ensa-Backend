import { z } from 'zod';
import { tx, one } from '../config/db.js';
import { definition } from '../config/modules.js';
import { get } from '../models/records.js';
import { check } from '../helpers/error.js';
import { audit } from '../models/audit.js';

const note = z.string().trim().min(1).max(3000);
const review = z.object({
  result: z.enum(['Pass', 'Fail', 'Hold', 'Return for correction', 'Re-inspection']),
  note: z.string().max(3000).optional(),
  action: z.string().max(3000).optional(),
  due: z.union([z.literal(''), z.iso.date()]).optional(),
  followUp: z.string().max(100).optional(),
});
const point = z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180)]);
function distance([lat, lon], [x, y]) {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((x - lat) * rad) / 2) ** 2 +
    Math.cos(lat * rad) * Math.cos(x * rad) * Math.sin(((y - lon) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, a)));
}
export async function quality(user, id, action, body) {
  const manager = ['review', 'exception'].includes(action);
  check(user.role === (manager ? 'QC Manager' : 'QC'), 403, 'FORBIDDEN');
  const module = action === 'review' ? 'production' : 'qcPlans';
  check(
    definition(user, module) &&
      (manager
        ? definition(user, module).level === 'edit'
        : user.permissions.factoryVisits === 'edit' && user.permissions.punches === 'edit'),
    403,
    'FORBIDDEN',
  );
  return tx(async (db) => {
    const row = await get(db, user, definition(user, module), id, true);
    check(body?.version === row.version, 409, 'VERSION_CONFLICT');
    const state = row.workflow;
    const date = new Date().toISOString();
    const clock = await one(
      db,
      "SELECT to_char(now() AT TIME ZONE 'Asia/Dhaka','YYYY-MM-DD') AS day,to_char(now() AT TIME ZONE 'Asia/Dhaka','HH24:MI') AS time",
    );
    if (module === 'qcPlans')
      check(row.status === 'Scheduled' && row.due <= clock.day, 409, 'VISIT_UNAVAILABLE');
    switch (action) {
      case 'review': {
        const input = review.parse(body);
        check(state.submittedAt, 409, 'NO_INSPECTION');
        if (input.result === 'Pass')
          check(
            row.fields['AQL result'] === 'Pass' &&
              Number(row.fields['Critical defects'] || 0) === 0 &&
              state.review?.result !== 'Return for correction',
            422,
            'REVIEW_FAILED',
          );
        else note.parse(input.note);
        if (['Fail', 'Re-inspection'].includes(input.result))
          check(input.due && input.action?.trim(), 422, 'FOLLOW_UP_REQUIRED');
        state.review = { ...input, date, actor: user.name };
        break;
      }
      case 'punch': {
        const { latitude, longitude, accuracy } = body.coords ?? {};
        const location = point.parse([latitude, longitude]);
        check(
          row.due === clock.day &&
            z.number().min(0).max(150).safeParse(accuracy).success &&
            distance(point.parse(row.fields.site), location) <= 150,
          422,
          'INVALID_GPS',
        );
        const punch = { time: clock.time, location, accuracy, at: date };
        if (body.action === 'in') {
          check(!state.punch, 409, 'ALREADY_CHECKED_IN');
          state.punch = { ...punch, orderIds: [row.parent] };
        } else {
          check(
            body.action === 'out' &&
              state.punch &&
              !state.punch.checkout &&
              state.evidence?.files.length === 2,
            409,
            'CHECKOUT_UNAVAILABLE',
          );
          state.punch.checkout = punch;
        }
        break;
      }
      case 'evidence': {
        const files = z.array(z.uuid()).length(2).parse(body.files);
        const rows = (
          await db.query(
            "SELECT id,filename AS name FROM attachments WHERE record=$1 AND author=$2 AND mime LIKE 'image/%' AND id=ANY($3::uuid[]) ORDER BY array_position($3::uuid[],id)",
            [id, user.id, files],
          )
        ).rows;
        check(
          rows.length === 2 && (!state.evidence || state.evidence.decision === 'Rejected'),
          409,
          'EVIDENCE_UNAVAILABLE',
        );
        state.evidence = {
          files: rows,
          time: clock.time,
          at: date,
          details: note.parse(body.details),
          alternative: note.parse(body.alternative),
          decision: state.punch ? 'GPS verified' : 'Pending approval',
        };
        break;
      }
      case 'checkoutException':
        check(state.evidence && state.punch && !state.punch.checkout, 409, 'CHECKOUT_UNAVAILABLE');
        Object.assign(state.evidence, {
          checkoutReason: note.parse(body.reason),
          requestedAt: date,
          decision: 'Pending approval',
        });
        break;
      case 'exception':
        check(state.evidence?.decision === 'Pending approval', 409, 'NO_PENDING_EVIDENCE');
        Object.assign(state.evidence, {
          decision: z.enum(['Approved', 'Rejected']).parse(body.decision),
          note: note.parse(body.note),
          reviewedBy: user.name,
          reviewedAt: date,
        });
        break;
      case 'missed':
        check(!state.punch && !state.missed, 409, 'INVALID_VISIT');
        state.missed = { reason: note.parse(body.reason), at: date };
        break;
      default:
        check(false);
    }
    await db.query('UPDATE records SET workflow=$1,updated_at=now(),version=version+1 WHERE id=$2', [
      state,
      id,
    ]);
    await audit(db, user, action, module, id, row.version + 1);
    return { id, version: row.version + 1 };
  });
}
