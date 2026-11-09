import { createHash } from 'node:crypto';
import { seededRng } from '../credit/credit.simulator';
import { OcrField, OcrPort, OcrRequest, OcrResult, sanitizeOcrFields } from './ocr.port';

const CITIES: [string, string, string][] = [
  ['Pune', 'Maharashtra', '411001'],
  ['Bengaluru', 'Karnataka', '560001'],
  ['Hyderabad', 'Telangana', '500001'],
  ['Jaipur', 'Rajasthan', '302001'],
  ['Kolkata', 'West Bengal', '700001'],
];
const FIRST = ['Asha', 'Ravi', 'Meera', 'Imran', 'Kavya'];
const LAST = ['Kumar', 'Sharma', 'Iyer', 'Khan', 'Rao'];
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

/**
 * DEV/TEST ONLY. Deterministic: the same bytes and kind always give the same fields, derived from the file hash.
 * It never reads the file's content, so the values are synthetic and carry `simulated: true`; the UI shows a
 * "Simulated extraction" badge. validateEnv refuses it in production.
 */
export class SimulatorOcr implements OcrPort {
  readonly provider = 'simulator';
  readonly isSimulator = true;

  async extract(req: OcrRequest): Promise<OcrResult> {
    const seed = createHash('sha256').update(req.data).update(`|${req.kind}`).digest('hex');
    const r = seededRng(seed);
    const pick = <T>(a: T[]): T => a[Math.floor(r() * a.length)]!;
    const digits = (n: number): string =>
      Array.from({ length: n }, () => String(Math.floor(r() * 10))).join('');
    const letters = (n: number): string =>
      Array.from({ length: n }, () => ALPHA[Math.floor(r() * ALPHA.length)]).join('');
    const conf = (): number => 6500 + Math.floor(r() * 3400);
    const name = `${pick(FIRST)} ${pick(LAST)}`;
    const [city, state, pin] = pick(CITIES);
    // paise, whole thousands of rupees
    const rupees = (lo: number, hi: number): string =>
      String((lo + Math.floor(r() * (hi - lo))) * 1000 * 100);
    const mk = (pairs: [string, string][]): OcrField[] =>
      pairs.map(([n, v]) => ({ name: n, value: v, confidenceBps: conf() }));
    let fields: OcrField[];
    switch (req.kind) {
      case 'PAN':
        fields = mk([
          ['panNumber', `${letters(5)}${digits(4)}${letters(1)}`],
          ['fullName', name],
          ['dobYear', String(1960 + Math.floor(r() * 40))],
        ]);
        break;
      case 'AADHAAR_MASKED':
        fields = mk([
          ['aadhaarLast4', digits(4)],
          ['fullName', name],
          ['state', state],
          ['pincode', pin],
        ]);
        break;
      case 'SALARY_SLIP': {
        const grossK = 30 + Math.floor(r() * 130);
        fields = mk([
          [
            'employerName',
            `[SIMULATED] ${pick(['Acme', 'Globex', 'Initech', 'Umbrella'])} Pvt Ltd`,
          ],
          ['fullName', name],
          ['month', '2026-09'],
          ['grossMonthlyMinor', String(grossK * 1000 * 100)],
          ['netMonthlyMinor', String(Math.floor(grossK * 0.85) * 1000 * 100)],
        ]);
        break;
      }
      case 'BANK_STATEMENT':
        fields = mk([
          ['accountLast4', digits(4)],
          ['bankName', '[SIMULATED] Sample Bank'],
          ['periodFrom', '2026-04-01'],
          ['periodTo', '2026-09-30'],
          ['avgBalanceMinor', rupees(20, 300)],
        ]);
        break;
      case 'ITR':
        fields = mk([
          ['assessmentYear', '2026-27'],
          ['fullName', name],
          ['grossTotalIncomeMinor', rupees(400, 2400)],
        ]);
        break;
      case 'FORM16':
        fields = mk([
          ['employerName', `[SIMULATED] ${pick(['Acme', 'Globex', 'Initech'])} Pvt Ltd`],
          ['assessmentYear', '2026-27'],
          ['grossSalaryMinor', rupees(400, 2400)],
        ]);
        break;
      case 'ADDRESS_PROOF':
        fields = mk([
          ['pincode', pin],
          ['city', city],
          ['state', state],
        ]);
        break;
      default:
        fields = [];
    }
    fields = sanitizeOcrFields(req.kind, fields);
    const overall = fields.length
      ? Math.round(fields.reduce((s, f) => s + f.confidenceBps, 0) / fields.length)
      : 0;
    return { provider: this.provider, simulated: true, fields, overallConfidenceBps: overall };
  }
}
