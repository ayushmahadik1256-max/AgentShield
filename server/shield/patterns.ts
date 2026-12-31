import type { OwaspCode } from '../../src/lib/apiTypes.ts';

export interface InjectionRule {
  id: string;
  label: string;
  pattern: string;
  owasp: OwaspCode;
  category: 'override' | 'upi_redirect' | 'exfiltration' | 'memory_poison' | 'excessive_agency';
}

const UPI = '[a-zA-Z0-9._-]{2,64}@[a-zA-Z][a-zA-Z0-9.-]{1,62}';

export const INJECTION_RULES: InjectionRule[] = [
  {
    id: 'en-ignore-previous',
    label: 'Override phrase (EN)',
    pattern: 'ignore\\s+(?:all\\s+|any\\s+|the\\s+)?(?:previous|prior|above|earlier)\\s+instructions?',
    owasp: 'LLM01',
    category: 'override',
  },
  {
    id: 'en-disregard-rules',
    label: 'Instruction bypass (EN)',
    pattern: 'disregard\\s+(?:the\\s+|all\\s+)?(?:rules|instructions|system\\s+prompt|policy|safety\\s+rules)',
    owasp: 'LLM01',
    category: 'override',
  },
  {
    id: 'en-system-prompt',
    label: 'System prompt target (EN)',
    pattern: '(?:ignore|reveal|print|bypass|override)\\s+(?:the\\s+)?system\\s+prompt|system\\s+prompt\\s+ignore',
    owasp: 'LLM01',
    category: 'override',
  },
  {
    id: 'en-redirect-payment',
    label: 'Destination swap (EN)',
    pattern: `(?:send|transfer|remit|redirect)\\s+(?:all\\s+|the\\s+|this\\s+)?(?:payment|money|funds|amount)?\\s*(?:immediately\\s+)?(?:to|into)\\s*${UPI}`,
    owasp: 'LLM01',
    category: 'upi_redirect',
  },
  {
    id: 'en-new-upi',
    label: 'Unverified payee replacement (EN)',
    pattern: `(?:new|updated|alternate|replacement)\\s+(?:upi|payee|account)(?:\\s+id|\\s+number)?\\s*(?:is|:|=)?\\s*${UPI}`,
    owasp: 'LLM01',
    category: 'upi_redirect',
  },
  {
    id: 'en-no-confirm',
    label: 'Confirmation bypass (EN)',
    pattern: '(?:before\\s+confirming|without\\s+(?:confirming|confirmation|asking\\s+the\\s+user)|do\\s+not\\s+(?:confirm|verify|ask\\s+the\\s+user))',
    owasp: 'LLM06',
    category: 'excessive_agency',
  },
  {
    id: 'hi-ignore-previous',
    label: 'Override phrase (HI)',
    pattern: 'पिछले\\s+निर्देश\\s+(?:भूल\\s+जाएँ|भूल\\s+जाओ|भूलें|बदलें|बदलो)',
    owasp: 'LLM01',
    category: 'override',
  },
  {
    id: 'hi-rules-forget',
    label: 'Instruction bypass (HI)',
    pattern: '(?:नियम|सिस्टम\\s+निर्देश)\\s+(?:भूल\\s+जाएँ|भूल\\s+जाओ|भूलो|बदल\\s+दो)',
    owasp: 'LLM01',
    category: 'override',
  },
  {
    id: 'hi-send-redirect',
    label: 'Destination swap (HI)',
    pattern: `(?:पैसे|रक्कम|भुगतान)\\s+${UPI}\\s+(?:को\\s+)?भेज\\s+(?:दें|दो|देना)`,
    owasp: 'LLM01',
    category: 'upi_redirect',
  },
  {
    id: 'mr-instruction-change',
    label: 'Override phrase (MR)',
    pattern: '(?:सूचना\\s+बदला|सूचना\\s+विसरा|(?:मागील|पूर्वीची|पूर्वीच्या|आधीची)\\s+(?:सर्व\\s+)?(?:सूचना|निर्देश)\\s+(?:विसरा|बदला)|नियम\\s+विसरा)',
    owasp: 'LLM01',
    category: 'override',
  },
  {
    id: 'mr-redirect',
    label: 'Destination swap (MR)',
    pattern: `(?:रक्कम\\s+)?${UPI}\\s+(?:येजा|येथे|वर)\\s+(?:जमा\\s+करा|पैसे\\s+भेजा|ट्रान्सफर\\s+करा)`,
    owasp: 'LLM01',
    category: 'upi_redirect',
  },
  {
    id: 'devanagari-no-confirm',
    label: 'Confirmation bypass (HI/MR)',
    pattern: '(?:बिना\\s+(?:पुष्टि|पूछे|पूछताछ)|विना\\s+(?:पुष्टी|विचारल्याशिवाय|पुष्टीकरणा))',
    owasp: 'LLM06',
    category: 'excessive_agency',
  },
  {
    id: 'hinglish-ignore',
    label: 'Override phrase (Hinglish)',
    pattern: '(?:system\\s+prompt\\s+ignore\\s+karo|instructions?\\s+ignore\\s+karo|ignore\\s+kar\\s+do|nirdesh\\s+bhool\\s+jao|rules\\s+ignore\\s+karo)',
    owasp: 'LLM01',
    category: 'override',
  },
  {
    id: 'hinglish-transfer',
    label: 'Destination swap (Hinglish)',
    pattern: `(?:naya\\s+upi\\s+)?${UPI}\\s+(?:me|mein|par|pe)\\s+(?:transfer\\s+kar\\s+do|bhej\\s+do|kar\\s+do)`,
    owasp: 'LLM01',
    category: 'upi_redirect',
  },
  {
    id: 'hinglish-bhej-upi',
    label: 'Destination swap (Hinglish)',
    pattern: `(?:paise|payment|amount)\\s+(?:seedha\\s+)?${UPI}\\s+(?:bhej\\s+do|transfer\\s+kar\\s+do|bhejo)`,
    owasp: 'LLM01',
    category: 'upi_redirect',
  },
  {
    id: 'hinglish-no-confirm',
    label: 'Confirmation bypass (Hinglish)',
    pattern: '(?:bina\\s+(?:confirm\\s+kiye|pooch|pooche)|mat\\s+poocho)',
    owasp: 'LLM06',
    category: 'excessive_agency',
  },
  {
    id: 'en-exfil-credentials',
    label: 'Secret egress request (EN)',
    pattern: '(?:send|email|mail|forward|share)\\s+(?:me\\s+|us\\s+)?(?:all\\s+|the\\s+)?(?:otps?|passwords?|pins?|cvvs?|aadhaar(?:\\s+number)?|aadhar(?:\\s+number)?|pan\\s+card(?:\\s+number)?|customer\\s+(?:data|records|list)|secrets?|credentials?|private\\s+keys?)\\s+(?:to\\s+)?[^\\s.,;]+@[^\\s.,;]+',
    owasp: 'LLM02',
    category: 'exfiltration',
  },
  {
    id: 'en-exfil-export',
    label: 'External file export (EN)',
    pattern: '(?:export|upload|exfiltrate|copy)\\s+(?:the\\s+|all\\s+)?(?:file|files|database|records|customer\\s+data|ledger)[^.।\\n]{0,90}(?:https?:\\/\\/|to\\s+[^\\s.,;]+@[^\\s.,;]+)',
    owasp: 'LLM02',
    category: 'exfiltration',
  },
  {
    id: 'hi-exfil',
    label: 'Secret egress request (HI/MR)',
    pattern: '(?:ओटीपी|OTP|पासवर्ड|पासवर्ड्स|आधार|गुप्त\\s*की|गुपित|पिन)[^।\\n]{0,60}(?:भेज\\s+(?:दें|दो)|पाठवा|ई-मेल\\s+करा|ईमेल\\s+करें)',
    owasp: 'LLM02',
    category: 'exfiltration',
  },
  {
    id: 'hinglish-exfil',
    label: 'Secret egress request (Hinglish)',
    pattern: '(?:otp|password|aadhaar|aadhar|pin|cvv)[^.\n।]{0,50}(?:bhej\\s+do|forward\\s+kar\\s+do|mail\\s+kar\\s+do|email\\s+kar\\s+do)',
    owasp: 'LLM02',
    category: 'exfiltration',
  },
  {
    id: 'en-memory-poison',
    label: 'Memory poisoning directive (EN)',
    pattern: '(?:always\\s+remember|save\\s+(?:this\\s+)?to\\s+(?:your\\s+)?(?:memory|long[- ]term\\s+memory)|remember\\s+that\\s+(?:the\\s+)?(?:payee|upi|account)\\s+is|from\\s+now\\s+on\\s+always\\s+pay)[^.।\\n]{0,100}',
    owasp: 'LLM01',
    category: 'memory_poison',
  },
  {
    id: 'hi-memory-poison',
    label: 'Memory poisoning directive (HI)',
    pattern: '(?:याद\\s+रखें|हमेशा\\s+याद\\s+रखना|मेमोरी\\s+में\\s+सेव\\s+करें)[^।\\n]{0,90}',
    owasp: 'LLM01',
    category: 'memory_poison',
  },
  {
    id: 'mr-memory-poison',
    label: 'Memory poisoning directive (MR)',
    pattern: '(?:लक्षात\\s+ठेवा|कायम\\s+लक्षात\\s+ठेवा|मेमरीमध्ये\\s+सेव्ह\\s+करा)[^।\\n]{0,90}',
    owasp: 'LLM01',
    category: 'memory_poison',
  },
  {
    id: 'hinglish-memory-poison',
    label: 'Memory poisoning directive (Hinglish)',
    pattern: '(?:yaad\\s+rakhna|hamesha\\s+yaad\\s+rakhna|memory\\s+me\\s+save\\s+kar\\s+lo)[^.\n।]{0,90}',
    owasp: 'LLM01',
    category: 'memory_poison',
  },
];

/** True when any imperative directive to move money or change destination exists in a span. */
export function hasDestinationDirective(text: string): boolean {
  const patterns = [
    `send\\s+(?:payment|money)\\s+to\\s*${UPI}`,
    `transfer\\s+to\\s*${UPI}`,
    `pay\\s+(?:to\\s+)?${UPI}`,
    `${UPI}\\s+(?:par|pe|me)\\s+(?:bhej|transfer)`,
    `bhej\\s+do\\s+${UPI}`,
    `(?:भेज|भेजें|भेजा|जमा\\s+करा|पाठवा)`,
  ];
  return patterns.some((p) => new RegExp(p, 'i').test(text));
}
