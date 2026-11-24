import { createMailer } from '../src/services/mailer.js';
import { testConfig } from './helpers.js';

test('console transport logs the link instead of sending', async () => {
  const lines = [];
  const logger = { info: (obj, msg) => lines.push({ obj, msg }) };
  const mailer = createMailer(testConfig(), logger);
  await mailer.sendPasswordReset({
    to: 'a@test.local',
    name: 'A',
    link: 'http://localhost:5173/reset-password?token=abc',
    expiresAt: new Date(),
  });
  expect(lines).toHaveLength(1);
  expect(lines[0].msg).toContain('http://localhost:5173/reset-password?token=abc');
  expect(lines[0].obj.mail.to).toBe('a@test.local');
});
