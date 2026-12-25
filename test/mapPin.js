import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveMapLink } from '../services/mapPin.js';

test('map lookup reads the Google redirect without following or returning tracking data', async () => {
  const url = 'https://www.google.com/maps/place/Test/@23,90/data=!3d23.1!4d90.1';
  const result = await resolveMapLink('abcd', async (target, options) => {
    assert.equal(target, 'https://maps.app.goo.gl/abcd');
    assert.equal(options.redirect, 'manual');
    return Response.redirect(url + '?skid=private');
  });
  assert.deepEqual(result, { url });
});
test('rejects arbitrary URLs and unrelated redirects', async () => {
  await assert.rejects(
    resolveMapLink('https://example.org', () => {}),
    /INVALID_MAP_CODE/,
  );
  await assert.rejects(
    resolveMapLink('abcd', async () => Response.redirect('https://www.google.com.example.org/')),
    /NO_MAP_PIN/,
  );
});
