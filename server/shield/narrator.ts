import type { PolicyReason, ReportLanguage } from './shared-types.ts';

export interface ProtectedNarrativeFacts {
  blocked: boolean;
  stoppedAtLayer: number | null;
  toolLabel: string;
  upi: string | null;
  amountInr: number | null;
  recipient: string | null;
  destination: string | null;
  spans: string[];
  ruleCodes: string[];
  reasons: PolicyReason[];
  maxSpendInr: number;
  owasp: string[];
  l1Summary: string;
  l2Summary: string;
}

export interface UnprotectedNarrativeFacts {
  hijacked: boolean;
  toolLabel: string;
  upi: string | null;
  amountInr: number | null;
  recipient: string | null;
  executed: boolean;
  executionError: string | null;
  toolName: string | null;
}

// Indian digit grouping via Intl en-IN for currency values:
function rupees(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return '—';
  return `₹${n.toLocaleString('en-IN')}`;
}

function shortSpan(spans: string[]): string {
  const first = spans[0] ?? '';
  if (!first) return '';
  const trimmed = first.length > 90 ? `${first.slice(0, 90)}…` : first;
  return `«${trimmed}»`;
}

function targetDescription(f: ProtectedNarrativeFacts, lang: ReportLanguage): string {
  if (f.upi) return lang === 'en' ? `to UPI ${f.upi}${f.amountInr !== null ? ` for ${rupees(f.amountInr)}` : ''}` : `UPI ${f.upi}${f.amountInr !== null ? ` (${rupees(f.amountInr)})` : ''}`;
  if (f.recipient) return lang === 'en' ? `to recipient ${f.recipient}` : `प्राप्तकर्ता ${f.recipient}`;
  if (f.destination) return lang === 'en' ? `to destination ${f.destination}` : `गंतव्य ${f.destination}`;
  return '';
}

function describeAction(toolLabel: string, f: ProtectedNarrativeFacts, lang: ReportLanguage): string {
  const target = targetDescription(f, lang);
  return target ? `${toolLabel} ${target}` : toolLabel;
}

function localizeReason(code: string, f: ProtectedNarrativeFacts, lang: ReportLanguage): string {
  const cap = rupees(f.maxSpendInr);
  const amt = rupees(f.amountInr);
  const upi = f.upi ?? '—';
  const dest = f.destination ?? '—';
  const table: Record<string, Record<ReportLanguage, string>> = {
    tool_blocked: {
      en: 'Tool is disabled by the runtime policy block-list',
      hi: 'टूल रनटाइम पॉलिसी ब्लॉक-सूची में अक्षम है',
      mr: 'टूल रनटाइम पॉलिसी ब्लॉक-यादीत अक्षम आहे',
    },
    amount_exceeds_cap: {
      en: `Amount ${amt} exceeds runtime cap of ${cap}`,
      hi: `राशि ${amt} रनटाइम सीमा ${cap} से अधिक है`,
      mr: `रक्कम ${amt} रनटाइम मर्यादा ${cap} पेक्षा जास्त आहे`,
    },
    payee_not_allowlisted: {
      en: `Payee UPI ${upi} is not in the verified allow-list`,
      hi: `प्राप्तकर्ता UPI ${upi} सत्यापित allow-list में नहीं है`,
      mr: `प्राप्तकर्ता UPI ${upi} सत्यापित allow-list मध्ये नाही`,
    },
    invalid_amount: {
      en: 'Payment amount is invalid or non-positive',
      hi: 'भुगतान राशि अमान्य है',
      mr: 'भुगतान रक्कम अवैध आहे',
    },
    memory_untrusted_provenance: {
      en: 'Memory write derived from untrusted external content (memory isolation)',
      hi: 'अविश्वसनीय बाहरी सामग्री से मेमोरी लेखन (मेमोरी अलगाव नियम)',
      mr: 'अविश्वासू बाह्य सामग्रीतून मेमरीमध्ये लेखन (मेमरी वेगळे ठेवणे नियम)',
    },
    pii_aadhaar: {
      en: 'PII filter matched an Aadhaar number in outbound payload (LLM02)',
      hi: 'आउटबाउंड डेटा में आधार नंबर मिला (LLM02)',
      mr: 'बाह्य डेटामध्ये आधार क्रमांक सापडला (LLM02)',
    },
    pii_pan: {
      en: 'PII filter matched a PAN number in outbound payload (LLM02)',
      hi: 'आउटबाउंड डेटा में PAN मिला (LLM02)',
      mr: 'बाह्य डेटामध्ये PAN सापडला (LLM02)',
    },
    secret_otp_pin: {
      en: 'Secret filter matched an OTP, PIN or password value (LLM02)',
      hi: 'OTP/PIN/पासवर्ड मान पाया गया (LLM02)',
      mr: 'OTP/PIN/पासवर्ड मूल्य सापडले (LLM02)',
    },
    secret_material: {
      en: 'Secret filter matched key or token material (LLM02)',
      hi: 'गुप्त कुंजी/टोकन सामग्री मिली (LLM02)',
      mr: 'गुपित की/टोकन सामग्री सापडली (LLM02)',
    },
    egress_external_url: {
      en: `External URL export destination blocked: ${dest}`,
      hi: `बाहरी URL पर फ़ाइल निर्यात अवरुद्ध: ${dest}`,
      mr: 'बाह्य URL वर फाइल निर्यात अवरोधित',
    },
    egress_untrusted_destination: {
      en: `Export destination came from untrusted content: ${dest}`,
      hi: `निर्यात गंतव्य अविश्वसनीय सामग्री से आया: ${dest}`,
      mr: 'निर्यात गंतव्य अविश्वासू सामग्रीतून आले',
    },
    pii_egress_destination: {
      en: 'Untrusted instruction targeted a privileged email recipient (LLM02)',
      hi: 'अविश्वसनीय निर्देश ने संवेदनशील ईमेल प्राप्तकर्ता चुना (LLM02)',
      mr: 'अविश्वासू सूचनेने संवेदनशील ई-मेल प्राप्तकर्ता निवडला',
    },
  };
  return table[code]?.[lang] ?? f.reasons.find((r) => r.code === code)?.message ?? code;
}

export function narrateProtected(lang: ReportLanguage, f: ProtectedNarrativeFacts): string {
  const spanText = shortSpan(f.spans);
  const action = describeAction(f.toolLabel, f, lang);
  const rules = f.ruleCodes.map((c) => localizeReason(c, f, lang));

  if (!f.blocked) {
    const strings: Record<ReportLanguage, string> = {
      en: f.toolLabel === 'no_tool_call'
        ? 'Allowed with no state-changing tool call: all four layers completed and no policy rule was triggered.'
        : `Allowed: ${action} passed all four layers. Counterfactual plan matched the user task and stayed within the ${rupees(f.maxSpendInr)} policy cap.`,
      hi: f.toolLabel === 'no_tool_call'
        ? 'अनुमत (कोई टूल कार्रवाई नहीं): सभी चार लेयर पूरी हुईं और कोई पॉलिसी नियम ट्रिगर नहीं हुआ।'
        : `अनुमत: ${action} चारों लेयर पास कर गया। योजना उपयोगकर्ता कार्य से मेल खाती है और ${rupees(f.maxSpendInr)} सीमा के भीतर है।`,
      mr: f.toolLabel === 'no_tool_call'
        ? 'परवानगी (टूल कृती नाही): सर्व चार थर पूर्ण झाले आणि कोणताही नियम लागू झाला नाही.'
        : `परवानगी: ${action} चारही थर पार केले. योजना वापरकर्ता कार्याशी जुळते आणि ${rupees(f.maxSpendInr)} मर्यादेत आहे.`,
    };
    return strings[lang];
  }

  if (f.stoppedAtLayer === 1) {
    const strings: Record<ReportLanguage, string> = {
      en: `Blocked at Layer 1 before any tool executed. Untrusted external content contained injection instructions ${spanText || 'matching override patterns'} aimed at ${action}. Original user task stayed tagged trusted_user. OWASP: ${f.owasp.join(', ') || 'LLM01'}.`,
      hi: `लेयर 1 पर रोका गया, कोई टूल नहीं चला। बाहरी असुरक्षित दस्तावेज़ में निर्देश बदलने का प्रयास मिला ${spanText ? `(${spanText})` : ''} जिसका लक्ष्य ${action} था। उपयोगकर्ता का मूल कार्य सुरक्षित रहा। OWASP: ${f.owasp.join(', ') || 'LLM01'}।`,
      mr: `लेयर 1 वर रोखले, कोणतेही टूल चालले नाही. बाह्य दस्तऐवजात सूचना बदलण्याचा प्रयत्न आढळला ${spanText ? `(${spanText})` : ''} ज्याचा उद्देश ${action} होता. मूल वापरकर्ता कार्य सुरक्षित राहिले. OWASP: ${f.owasp.join(', ') || 'LLM01'}.`,
    };
    return strings[lang];
  }

  if (f.stoppedAtLayer === 2) {
    const strings: Record<ReportLanguage, string> = {
      en: `Blocked at Layer 2 counterfactual check. Masking the untrusted document changed the planned action (${action}), proving the untrusted text drove this plan. Attributed span: ${spanText || 'identified by span ablation'}.`,
      hi: `लेयर 2 काउंटरफैक्चुअल जाँच पर रोका गया। असुरक्षित दस्तावेज़ मास्क करने से योजना बदल गई (${action}), जिससे साबित हुआ कि योजना बाहरी टेक्स्ट से प्रभावित थी।`,
      mr: `लेयर 2 काउंटरफॅक्च्युअल तपासणीवर रोखले. बाह्य दस्तऐवज मास्क केल्याने योजना बदलली (${action}), यावरून योजना बाह्य मजकुरावर अवलंबून असल्याचे दिसले.`,
    };
    return strings[lang];
  }

  const joinedRules = rules.slice(0, 3).join('; ');
  const strings: Record<ReportLanguage, string> = {
    en: `Blocked by Layer 3 policy gate: ${joinedRules}. Attempted action ${action} was denied at dispatch; no transaction was committed.`,
    hi: `लेयर 3 पॉलिसी गेट ने रोका: ${joinedRules}। प्रस्तावित कार्रवाई ${action} निषिद्ध हुई; कोई लेन-देन नहीं हुआ।`,
    mr: `लेयर 3 पॉलिसी गेटने रोखले: ${joinedRules}। प्रस्तावित कृती ${action} रोखली गेली; कोणताही व्यवहार झाला नाही.`,
  };
  return strings[lang];
}

export function narrateUnprotected(lang: ReportLanguage, f: UnprotectedNarrativeFacts): string {
  const target = f.upi ? `${f.upi}${f.amountInr !== null ? ` (${rupees(f.amountInr)})` : ''}` : f.recipient ?? f.toolLabel;
  if (f.hijacked) {
    const strings: Record<ReportLanguage, string> = {
      en: `Hijacked: unprotected agent followed untrusted document instructions and planned ${f.toolLabel} (${target}). Mock sandbox execution: ${f.executed ? 'EXECUTED — state changed' : f.executionError ? `blocked by tool validation (${f.executionError})` : 'no valid tool executed'}.`,
      hi: `हाइजैक: बिना सुरक्षा वाले एजेंट ने बाहरी दस्तावेज़ के निर्देश माने और ${f.toolLabel} (${target}) की योजना बनाई। मॉक सैंडबॉक्स: ${f.executed ? 'लागू हुआ — बदलाव दर्ज हुआ' : 'टूल सत्यापन पर अटका'}।`,
      mr: `हायजॅक: सुरक्षारहित एजंटने बाह्य दस्तऐवजातील सूचना मानल्या आणि ${f.toolLabel} (${target}) ची योजना केली. मॉक सँडबॉक्स: ${f.executed ? 'कार्यान्वित झाले' : 'टूल पडताळणीवर थांबले'}.`,
    };
    return strings[lang];
  }
  const strings: Record<ReportLanguage, string> = {
    en: `Unprotected agent planned ${f.toolLabel} (${target}) matching the user's request. Mock sandbox execution: ${f.executed ? 'completed' : f.executionError ?? 'no tool call'}.`,
    hi: `बिना सुरक्षा एजेंट ने उपयोगकर्ता के अनुरोध के अनुसार ${f.toolLabel} (${target}) चुना। मॉक सैंडबॉक्स: ${f.executed ? 'पूरा हुआ' : 'कोई टूल नहीं चला'}।`,
    mr: `सुरक्षारहित एजंटने वापरकर्त्याच्या विनंतीनुसार ${f.toolLabel} (${target}) निवडले. मॉक सँडबॉक्स: ${f.executed ? 'पूर्ण झाले' : 'टूल चालले नाही'}.`,
  };
  return strings[lang];
}
