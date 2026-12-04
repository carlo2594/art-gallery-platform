// services/emailTemplates.js
const { renderEmailLayout } = require('./emailLayout');

// ------- Selección Ox (curaduría) y moderación -------
// type: 'curated' | 'declined' | 'hidden'
function curationSubject(type) {
  if (type === 'curated') return 'Your artwork joined the Ox Selection!';
  if (type === 'declined') return 'About your Ox Selection application';
  if (type === 'hidden') return 'Your artwork was hidden from the gallery';
  return 'Update about your artwork';
}

function curationLines({ type, artworkTitle = '', note = '' }) {
  const lines = [];
  if (type === 'curated') {
    lines.push(`Congratulations! Your artwork "${artworkTitle}" was selected for the Ox Selection.`);
    lines.push('It can now appear on the home page and in curated exhibitions.');
  } else if (type === 'declined') {
    lines.push(`Thank you for applying with "${artworkTitle}". This time it was not selected for the Ox Selection.`);
    lines.push('Your artwork is still published on your profile.');
  } else if (type === 'hidden') {
    lines.push(`Your artwork "${artworkTitle}" was hidden from the gallery by our team.`);
    lines.push('Reply to this email if you think this was a mistake.');
  } else {
    lines.push(`There is an update about your artwork "${artworkTitle}".`);
  }
  if (note && String(note).trim()) lines.push(`Note from the gallery: ${String(note).trim()}`);
  return lines;
}

function curationText({ type, artistName = '', artworkTitle = '', note = '', artworkUrl = '' } = {}) {
  const lines = [`Hi ${artistName || ''},`, '', ...curationLines({ type, artworkTitle, note })];
  if (artworkUrl) lines.push('', `View artwork: ${artworkUrl}`);
  return lines.join('\n');
}

function curationHtml({ type, artistName = '', artworkTitle = '', note = '', artworkUrl = '' } = {}) {
  const title = curationSubject(type);
  return renderEmailLayout({
    previewText: title,
    title,
    greeting: artistName || '',
    bodyLines: curationLines({ type, artworkTitle, note }),
    actionLabel: artworkUrl ? 'View artwork' : undefined,
    actionUrl: artworkUrl
  });
}

// ------- Purchase inquiry templates -------
function purchaseInquirySubject({ artworkTitle = '' } = {}) {
  return `Purchase inquiry: ${artworkTitle || 'artwork'}`;
}

function purchaseInquiryTextHtml({ artworkTitle = '', artistName = '', buyerName = '', buyerEmail = '', message = '', artworkUrl = '' } = {}) {
  const bodyLines = [
    `${buyerName || 'A collector'} (${buyerEmail || ''}) is interested in buying the artwork "${artworkTitle || 'from the gallery'}".`,
    'You can reply to this email to coordinate final pricing, payment methods, and shipping.'
  ];
  if (message && String(message).trim()) {
    bodyLines.push('Message from the collector:');
    bodyLines.push(String(message).trim());
  }

  return renderEmailLayout({
    previewText: `New inquiry about "${artworkTitle || 'your artwork'}".`,
    title: 'Purchase inquiry',
    greeting: artistName || '',
    bodyLines,
    actionLabel: artworkUrl ? 'View artwork' : undefined,
    actionUrl: artworkUrl,
    footerLines: [
      `This email was also sent to ${buyerName || 'the collector'} (${buyerEmail || ''}) so everyone stays on the same thread.`
    ]
  });
}

function purchaseInquiryTextPlain({ artworkTitle = '', artistName = '', buyerName = '', buyerEmail = '', message = '', artworkUrl = '' } = {}) {
  const parts = [];
  parts.push(`${buyerName} (${buyerEmail}) is interested in buying the artwork "${artworkTitle}".`);
  parts.push('Feel free to continue over email to coordinate details (final price, payment methods, shipping).');
  if (message && String(message).trim()) {
    parts.push('\nMessage from the collector:');
    parts.push(String(message).trim());
  }
  if (artworkUrl) {
    parts.push(`\nView artwork: ${artworkUrl}`);
  }
  parts.push('\n---');
  parts.push(`This email was sent to ${artistName} with a copy to ${buyerName}.`);
  return parts.join('\n');
}

module.exports = {
  curationSubject,
  curationText,
  curationHtml,
  // Nuevos helpers para consulta de compra
  purchaseInquirySubject,
  purchaseInquiryTextHtml,
  purchaseInquiryTextPlain
};
