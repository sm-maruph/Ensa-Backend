import { list } from '../models/records.js';
import * as files from '../services/files.js';
import * as service from '../services/records.js';
import * as v from '../validators/input.js';

export const browse = (r) => list(r.user, r.def, v.page.parse(r.query));
export const read = (r) => service.detail(r.user, r.def, r.params.id);
export const write = (r) => service.save(r.user, r.def, r.params.id, r.body);
export const archive = (r) =>
  service.archive(r.user, r.def, r.params.id, v.version.parse(r.body?.version));
export const comment = (r) => service.addComment(r.user, r.def, r.params.id, v.comment.parse(r.body));

export const resolveComment = (r) =>
  files.resolveComment(r.user, r.def, { id: r.params.id, comment: v.id.parse(r.params.comment) });
export const upload = (r) => files.upload(r.user, r.def, r.params, r.body, r.get('content-type'));
export async function download(r, res) {
  const row = await files.download(r.user, r.def, { id: r.params.id, file: v.id.parse(r.params.file) });
  res.set('Content-Disposition', 'attachment').type(row.mime).send(row.content);
}
