import { pool } from '../config/db.js';
import { scope, project } from './records.js';
// A page for the React workspace. Keep file contents out of the initial load.
// The visible CTE enforces the same access policy as individual record reads.
export async function workspacePage(user, def, filter) {
  const { where, args, bind } = scope(user, def, filter);
  const audience = user.role === 'Buyer' ? user.buyer : null;
  const masked = def.masked;
  const assignments = def.module === 'orders' && !masked;
  const sql = `
WITH visible AS (
 SELECT r.* FROM records r WHERE ${where}
 ORDER BY r.updated_at DESC,r.id DESC LIMIT ${bind(filter.limit + 1)} OFFSET ${bind(filter.offset)}
)
SELECT r.*,r.due::text AS deadline,
${
  assignments
    ? `(SELECT jsonb_object_agg(CASE WHEN a.role='QC' THEN 'QC officer' ELSE 'Merchandiser' END,a.id)
 FROM assignments s JOIN accounts a ON s.account=a.id WHERE s.record=r.id) AS assignments,`
    : ''
}
${
  masked
    ? ''
    : `(SELECT jsonb_agg(item) FROM (
 SELECT e.at AS date,e.role,a.name AS actor,e.action AS summary,e.changes
 FROM events e JOIN accounts a ON a.id=e.actor WHERE e.target=r.id ORDER BY e.seq DESC LIMIT 100
 ) item) AS history,
 (SELECT jsonb_agg(jsonb_build_object('id',f.id,'type',f.mime,'name',f.filename,'kind',f.kind) ORDER BY created_at)
 FROM attachments f WHERE f.record=r.id) AS files,`
}
 (SELECT jsonb_agg(item ORDER BY item.date) FROM (
 SELECT c.id,c.body AS message,c.created_at AS date,c.resolved_at AS resolved,
 CASE WHEN a.role='Buyer' THEN a.buyer ELSE a.name END AS author,a.role='Buyer' AS "buyerComment"
 FROM comments c JOIN accounts a ON a.id=c.author WHERE c.record=r.id
 ${masked ? "AND c.audience<>'' AND c.audience=" + (audience ? bind(audience) : "(r.fields->>'Buyer')") : ''}
 ORDER BY c.created_at DESC LIMIT 100) item) AS comments,
 EXISTS(SELECT FROM alert_reads ar WHERE ar.record=r.id AND ar.account=${bind(user.id)} AND ar.version=r.version) AS seen
FROM visible r ORDER BY r.updated_at DESC,r.id DESC`;
  const { rows } = await pool.query(sql, args);
  return {
    hasMore: rows.length > filter.limit,
    items: rows.slice(0, filter.limit).map((r) => ({
      ...project({ ...r, due: r.deadline }, def),
      history: r.history ?? [],
      comments: r.comments ?? [],
      seen: r.seen,
      assignments: r.assignments ?? {},
      attachments: r.files ?? [],
      ...(masked
        ? {}
        : {
            ...r.workflow,
            quotes: r.quotes,
            shipmentRevisions: r.revisions,
            submissions: r.submissions,
          }),
    })),
  };
}
