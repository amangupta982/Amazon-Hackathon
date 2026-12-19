import type { ItemType, Urgency } from '../types/api';

export interface ParsedShelterMessage {
  item: ItemType;
  qty: number;
  urgency: Urgency;
  notes: string;
  confidence: number;
  needsManualReview: boolean;
}

/**
 * Local Hinglish/English fallback parser matching the Bedrock
 * `parse_shelter_message` Lambda contract for demo mode.
 */
export function parseHinglishMessage(raw: string): ParsedShelterMessage {
  const text = raw.trim();
  const lower = text.toLowerCase();

  let item: ItemType = 'blanket';
  let hasItem = false;
  if (/(jacket|garam kapde|coat|sweater|hoodie)/.test(lower)) {
    item = 'jacket';
    hasItem = true;
  } else if (/(blanket|kambal|razai|quilt|chadar)/.test(lower)) {
    item = 'blanket';
    hasItem = true;
  }

  const qtyMatch = lower.match(/\b(\d{1,3})\b/);
  const qty = qtyMatch ? Math.max(1, parseInt(qtyMatch[1], 10)) : 10;

  let urgency: Urgency = 'medium';
  if (/(turant|urgent|critical|emergency|bahut zaroori|abhi|tonight|aaj raat|freezing)/.test(lower)) {
    urgency = 'critical';
  } else if (/(jaldi|high|soon|zaroori|cold)/.test(lower)) {
    urgency = 'high';
  } else if (/(low|kal|tomorrow|whenever)/.test(lower)) {
    urgency = 'low';
  }

  const confidence = hasItem && qtyMatch ? 0.92 : hasItem || qtyMatch ? 0.72 : 0.45;
  return {
    item,
    qty,
    urgency,
    notes: text,
    confidence,
    needsManualReview: confidence < 0.7,
  };
}
