import { useCallback, useState } from 'react';

// English and Kannada labels for the QC station (SYNOPSIS 8: "English and Kannada labels on
// operator and QC screens"). Only the words an inspector reads at the station are translated;
// codes, numbers and units stay as they are.

const STRINGS = {
  en: {
    title: 'QC Station',
    line: 'Line',
    batch: 'Batch',
    chooseBatch: 'Choose a batch to inspect',
    unit: 'Unit ID',
    record: 'Record inspection',
    pass: 'Pass',
    fail: 'Fail',
    willPass: 'Passes all checks',
    willRework: 'Fails: goes to rework',
    willScrap: 'Fails again: scrapped',
    online: 'Online',
    offline: 'Offline',
    queued: 'waiting to sync',
    syncNow: 'Sync now',
    rejectRate: 'Reject rate',
    limit: 'limit',
    inspected: 'Inspected',
    passed: 'Passed',
    reworked: 'Reworked',
    scrapped: 'Scrapped',
    hold: 'QC hold: reject rate above the limit. Tell the plant manager.',
    releaseHold: 'Release hold',
    reinspect: 'Units to re-inspect',
    recent: 'Recent inspections',
    noneYet: 'No inspections yet',
    trace: 'Trace',
    fillMl: 'Fill volume',
    labelOffsetMm: 'Label offset',
    weightG: 'Weight',
    seal: 'Seal',
    barcode: 'Barcode',
    batchCode: 'Batch code',
    expiry: 'Expiry date',
    print: 'Print',
    range: 'Range',
    max: 'at most',
    language: 'ಕನ್ನಡ',
  },
  kn: {
    title: 'ಗುಣಮಟ್ಟ ತಪಾಸಣೆ ಕೇಂದ್ರ',
    line: 'ಲೈನ್',
    batch: 'ಬ್ಯಾಚ್',
    chooseBatch: 'ತಪಾಸಣೆಗೆ ಬ್ಯಾಚ್ ಆಯ್ಕೆಮಾಡಿ',
    unit: 'ಘಟಕ ಸಂಖ್ಯೆ',
    record: 'ತಪಾಸಣೆ ದಾಖಲಿಸಿ',
    pass: 'ಸರಿ',
    fail: 'ತಪ್ಪು',
    willPass: 'ಎಲ್ಲಾ ಪರಿಶೀಲನೆಗಳಲ್ಲಿ ಉತ್ತೀರ್ಣ',
    willRework: 'ಅನುತ್ತೀರ್ಣ: ಮರುಕೆಲಸಕ್ಕೆ',
    willScrap: 'ಮತ್ತೆ ಅನುತ್ತೀರ್ಣ: ತಿರಸ್ಕೃತ',
    online: 'ಆನ್‌ಲೈನ್',
    offline: 'ಆಫ್‌ಲೈನ್',
    queued: 'ಸಿಂಕ್‌ಗಾಗಿ ಕಾಯುತ್ತಿವೆ',
    syncNow: 'ಈಗ ಸಿಂಕ್ ಮಾಡಿ',
    rejectRate: 'ತಿರಸ್ಕಾರ ದರ',
    limit: 'ಮಿತಿ',
    inspected: 'ತಪಾಸಣೆ',
    passed: 'ಉತ್ತೀರ್ಣ',
    reworked: 'ಮರುಕೆಲಸ',
    scrapped: 'ತಿರಸ್ಕೃತ',
    hold: 'ಗುಣಮಟ್ಟ ತಡೆ: ತಿರಸ್ಕಾರ ದರ ಮಿತಿ ಮೀರಿದೆ. ಸ್ಥಾವರ ವ್ಯವಸ್ಥಾಪಕರಿಗೆ ತಿಳಿಸಿ.',
    releaseHold: 'ತಡೆ ತೆಗೆಯಿರಿ',
    reinspect: 'ಮರುತಪಾಸಣೆಗೆ ಘಟಕಗಳು',
    recent: 'ಇತ್ತೀಚಿನ ತಪಾಸಣೆಗಳು',
    noneYet: 'ಇನ್ನೂ ತಪಾಸಣೆ ಇಲ್ಲ',
    trace: 'ಜಾಡು',
    fillMl: 'ತುಂಬಿದ ಪ್ರಮಾಣ',
    labelOffsetMm: 'ಲೇಬಲ್ ಸ್ಥಾನಪಲ್ಲಟ',
    weightG: 'ತೂಕ',
    seal: 'ಮುದ್ರೆ',
    barcode: 'ಬಾರ್‌ಕೋಡ್',
    batchCode: 'ಬ್ಯಾಚ್ ಸಂಕೇತ',
    expiry: 'ಅವಧಿ ಮುಗಿಯುವ ದಿನಾಂಕ',
    print: 'ಮುದ್ರಣ',
    range: 'ವ್ಯಾಪ್ತಿ',
    max: 'ಗರಿಷ್ಠ',
    language: 'English',
  },
};

const KEY = 'ff-qc-lang';

/** The station's language (saved per browser) and its translate function. */
export function useQcLanguage() {
  const [lang, setLang] = useState(() => {
    try {
      return localStorage.getItem(KEY) === 'kn' ? 'kn' : 'en';
    } catch {
      return 'en';
    }
  });
  const toggle = useCallback(() => {
    setLang((l) => {
      const next = l === 'en' ? 'kn' : 'en';
      try {
        localStorage.setItem(KEY, next);
      } catch {
        /* the choice is kept for this session only */
      }
      return next;
    });
  }, []);
  const t = useCallback((key) => STRINGS[lang][key] ?? STRINGS.en[key] ?? key, [lang]);
  return { lang, toggle, t };
}
