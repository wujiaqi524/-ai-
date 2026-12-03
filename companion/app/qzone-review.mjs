import fs from 'node:fs';
import crypto from 'node:crypto';
export const QZONE_REVIEW_FILE = 'E:/NimuQDock-dsh/companion/app/qzone-review.json';
export function requestQzoneReview() {
  fs.writeFileSync(QZONE_REVIEW_FILE, JSON.stringify({ id: crypto.randomUUID(), source: 'completed-owner-chat' }));
}
