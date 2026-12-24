/**
 * Single Tamil dictionary for the app. Rule: every label, placeholder, hint and error lives here
 * in natural Tamil. Only the brand name and vehicle numbers stay in English.
 */
export const ta = {
  brand: {
    name: 'Me & Mech',
    product: 'Workshop OS',
  },

  nav: {
    home: 'முகப்பு',
    jobs: 'வேலைகள்',
    customers: 'வாடிக்கையாளர்கள்',
    voice: 'குரல்',
    reports: 'அறிக்கைகள்',
    settings: 'அமைப்புகள்',
  },

  common: {
    save: 'சேமி',
    cancel: 'ரத்து',
    back: 'பின்னே',
    add: 'சேர்',
    search: 'தேடு',
    loading: 'ஏற்றுகிறது…',
    retry: 'மீண்டும் முயற்சிக்கவும்',
    optional: 'விருப்பம்',
    somethingWrong: 'ஏதோ தவறு ஏற்பட்டது. மீண்டும் முயற்சிக்கவும்.',
    needsInternet: 'இதற்கு இணைய இணைப்பு தேவை',
  },

  workshop: {
    registerTitle: 'உங்கள் பட்டறை விவரங்கள்',
    shopName: 'பட்டறை பெயர்',
    ownerName: 'உரிமையாளர் பெயர்',
    city: 'ஊர்',
    address: 'முகவரி',
    gstNumber: 'GST எண் (விருப்பம்)',
    billPrefix: 'பில் முன்னொட்டு',
    billPrefixHint: 'பில் எண்ணின் தொடக்கம் (எ.கா. AKS)',
    register: 'பதிவு செய்',
    registrationFailed: 'பதிவு தோல்வியடைந்தது. மீண்டும் முயற்சிக்கவும்.',
    alreadyExists: 'இந்த எண்ணில் ஏற்கனவே பட்டறை உள்ளது. உள்நுழையவும்.',
  },

  home: {
    greeting: (ownerName: string) => `வணக்கம், ${ownerName}`,
    trialBanner: '30 நாள் சிறப்பு இலவச அனுபவம் — எல்லா வசதிகளையும் பயன்படுத்துங்கள்',
    pendingBills: 'நிலுவை பில்கள்',
    revenue30Days: '30 நாள் வருமானம்',
    newJobCard: '+ புதிய வேலை அட்டை',
    newJobCardHint: 'வாடிக்கையாளர் & வண்டியைத் தேர்ந்தெடுத்துத் தொடங்கவும்',
    recentJobs: 'சமீபத்திய வேலைகள்',
    noRecentJobs: 'இன்னும் வேலைகள் இல்லை',
    newCustomerVehicle: '+ புதிய வாடிக்கையாளர் / வண்டி',
  },

  job: {
    title: 'வேலை அட்டை',
    newTitle: 'புதிய வேலை அட்டை',
    customer: 'வாடிக்கையாளர்',
    vehicle: 'வண்டி',
    jobType: 'வேலை வகை',
    generalService: 'பொது சேவை',
    items: 'பொருட்கள் / சேவைகள்',
    itemDescription: 'விவரம்',
    itemQuantity: 'எண்ணிக்கை',
    itemPrice: 'விலை (₹)',
    itemExample: 'என்ஜின் ஆயில் மாற்றம்',
    addItem: '+ இன்னொரு பொருள்',
    save: 'வேலை அட்டையைச் சேமி',
    emptyTitle: 'இன்னும் வேலை அட்டைகள் இல்லை',
  },

  status: {
    draft: 'வரைவு',
    in_progress: 'நடைபெறுகிறது',
    invoiced: 'பில் தயார்',
    paid: 'பணம் பெறப்பட்டது',
  },

  payment: {
    pending: 'நிலுவை',
    paid: 'செலுத்தப்பட்டது',
    cash: 'ரொக்கம்',
    upi: 'UPI',
    card: 'கார்டு',
  },

  invoice: {
    title: 'பில்',
    bills: 'பில்கள்',
    revenue: 'வருமானம்',
  },
} as const;

export type JobStatusKey = keyof typeof ta.status;
