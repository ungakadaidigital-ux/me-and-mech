export const INVOICE_MESSAGES = {
  sent: 'WhatsApp அனுப்பப்பட்டது ✓',
  failed: 'WhatsApp அனுப்பல் தோல்வி. மீண்டும் முயற்சிக்கவும்.',
  badCustomerPhone: 'வாடிக்கையாளரின் கைபேசி எண் சரியாக இல்லை. வாடிக்கையாளர் விவரத்தில் எண்ணைச் சரிசெய்யுங்கள்.',
  offlineSend: 'WhatsApp அனுப்ப இணைய இணைப்பு தேவை',
  offlinePay: 'பணம் பெற்றதைப் பதிவு செய்ய இணைய இணைப்பு தேவை — தரவு இழக்காது, காத்திருக்கவும்',
  sharePdf: 'பில் PDF பகிர்',
  pdfFailed: 'PDF தயாராகவில்லை. சிறிது நேரம் கழித்து முயலுங்கள்.',
  offlineShare: 'PDF பகிர இணைய இணைப்பு தேவை',
} as const;

export function shareText(invoiceNumber: string, url: string): string {
  return `பில் ${invoiceNumber}\n${url}\n(இந்த இணைப்பு 1 மணி நேரம் மட்டும் செல்லும்)`;
}

const REASONS: Record<string, string> = {
  opted_out: 'வாடிக்கையாளர் WhatsApp செய்திகளை நிறுத்தியுள்ளார்.',
  not_on_whatsapp: 'இந்த எண்ணில் WhatsApp இல்லை.',
  trai_24h_cap: 'இந்த வாடிக்கையாளருக்கு இன்று அதிகபட்ச செய்திகள் அனுப்பப்பட்டுவிட்டன. நாளை முயலுங்கள்.',
  limit_invoice_day: 'இந்த பில் இன்று பலமுறை அனுப்பப்பட்டுவிட்டது. நாளை முயலுங்கள்.',
  limit_workshop_hour: 'ஒரு மணி நேரத்தில் அதிகமாக அனுப்பிவிட்டீர்கள். சிறிது நேரம் கழித்து முயலுங்கள்.',
  limit_workshop_day: 'இன்றைய அனுப்பும் வரம்பு முடிந்தது. நாளை முயலுங்கள்.',
  limit_recipient_day: 'இன்றைய அனுப்பும் வரம்பு முடிந்தது. நாளை முயலுங்கள்.',
};

export function messageForReason(reason?: string): string {
  return (reason && REASONS[reason]) || INVOICE_MESSAGES.failed;
}
