import nodemailer from 'nodemailer';

const fmt = (date) => new Date(date).toUTCString();

function inviteMessage({ to, name, link, inviterName, plantName, expiresAt }) {
  const subject = 'You have been invited to FactoryFlow';
  const text = [
    `Hello ${name},`,
    '',
    `${inviterName} invited you to FactoryFlow${plantName ? ` (${plantName})` : ''}.`,
    'Open this link to choose a password and sign in:',
    link,
    '',
    `The link works once and expires on ${fmt(expiresAt)}.`,
  ].join('\n');
  return { to, subject, text };
}

function resetMessage({ to, name, link, expiresAt }) {
  const subject = 'Reset your FactoryFlow password';
  const text = [
    `Hello ${name},`,
    '',
    'Someone asked to reset the password for this account. Open this link to choose a new one:',
    link,
    '',
    `The link works once and expires on ${fmt(expiresAt)}.`,
    'If this was not you, ignore this email; your password stays the same.',
  ].join('\n');
  return { to, subject, text };
}

/**
 * Mailer with one method per message. MAIL_TRANSPORT=console logs the link instead of sending
 * (development); smtp sends through Nodemailer. Tests inject their own { send } capture.
 */
export function createMailer(config, logger, transport) {
  let send;
  if (transport) {
    send = transport.send;
  } else if (config.MAIL_TRANSPORT === 'smtp') {
    const smtp = nodemailer.createTransport({
      host: config.SMTP_HOST,
      port: config.SMTP_PORT,
      secure: config.SMTP_SECURE,
      auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASS } : undefined,
    });
    send = (message) => smtp.sendMail({ from: config.MAIL_FROM, ...message });
  } else {
    send = async (message) => {
      const files = (message.attachments ?? []).map((a) => a.filename);
      logger.info(
        { mail: { to: message.to, subject: message.subject, link: message.link, files } },
        `[mail:console] ${message.subject} -> ${message.to}\n    ${message.link}` +
          (files.length ? `\n    attached: ${files.join(', ')}` : ''),
      );
    };
  }

  return {
    /** A critical alert (module 17): breakdowns, QC holds. */
    sendAlert: ({ to, name, title, body, link }) =>
      send({
        to,
        subject: `[FactoryFlow] ${title}`,
        text: [`Hello ${name},`, '', title, body, '', link ? `Open: ${link}` : '']
          .filter((l) => l !== undefined)
          .join('\n'),
        link,
        kind: 'alert',
      }),
    /** The weekly report (module 18), with the PDF and Excel files attached. */
    sendReport: ({ to, name, subject, summary, link, attachments }) =>
      send({
        to,
        subject: `[FactoryFlow] ${subject}`,
        text: [`Hello ${name},`, '', ...summary, '', link ? `Open: ${link}` : ''].join('\n').trim(),
        link,
        attachments,
        kind: 'report',
      }),
    sendInvite: (data) => send({ ...inviteMessage(data), link: data.link, kind: 'invite' }),
    sendPasswordReset: (data) => send({ ...resetMessage(data), link: data.link, kind: 'reset' }),
  };
}
