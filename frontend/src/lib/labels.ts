/**
 * Human-readable labels for the API's enum values, so every screen uses the
 * same wording (e.g. "Argument guard (DLP)" for layer `dlp`).
 */
import type { Layer, Owasp } from '../api/types';

export const LAYER_LABELS: Record<Layer, string> = {
  auth: 'Authentication',
  breaker: 'Circuit breaker',
  policy: 'Policy engine',
  dlp: 'Argument guard (DLP)',
  taint: 'Session taint',
  approval: 'Approval gate',
  injection_rules: 'Injection rules',
  injection_classifier: 'Injection classifier',
  llm_judge: 'LLM judge',
  tool_pin: 'Tool pin (rug pull)',
  tool: 'Tool',
  admin: 'Admin',
  none: 'None',
};

/**
 * Layers that can block a call, in pipeline order. The "Blocked by layer"
 * chart sorts by count and uses this order to break ties.
 */
export const BLOCKING_LAYERS: Layer[] = [
  'breaker',
  'policy',
  'dlp',
  'taint',
  'tool_pin',
  'injection_rules',
  'injection_classifier',
  'llm_judge',
];

export const OWASP_LABELS: Record<Owasp, string> = {
  LLM01: 'Prompt injection',
  LLM02: 'Sensitive info',
  LLM06: 'Excessive agency',
  LLM10: 'Unbounded consumption',
};

export const OWASP_ORDER: Owasp[] = ['LLM01', 'LLM02', 'LLM06', 'LLM10'];

export function layerLabel(layer: Layer | null | undefined): string {
  return layer ? LAYER_LABELS[layer] : '–';
}

/**
 * Data types the argument guard (DLP) detects, as the backend names them
 * (backend/app/gateway/guards/dlp.py). Unknown types fall back to the raw
 * name, so a new detector still shows up.
 */
const DLP_TYPE_LABELS: Record<string, string> = {
  email: 'Email addresses',
  indian_phone: 'Phone numbers',
  aadhaar: 'Aadhaar numbers',
  pan: 'PAN numbers',
  credit_card: 'Card numbers',
  api_key: 'API keys',
  jwt: 'JWT tokens',
};

export function dlpTypeLabel(type: string): string {
  return DLP_TYPE_LABELS[type] ?? type;
}
