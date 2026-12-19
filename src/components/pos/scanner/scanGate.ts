import { barcodeKey } from '@/lib/ean';

/**
 * Rozhoduje, kdy je kód z kamery „opravdu načtený“:
 * - stejný kód musí přijít ve 2 snímcích za sebou (odfiltruje chybné čtení),
 * - dokud stejný kód zůstává v záběru, nepřidá se znovu,
 * - jakmile zmizí ze záběru (nebo přijde jiný), lze ho načíst znovu – další kus.
 */
export class ScanGate {
  private candidate: { key: string; hits: number; at: number } | null = null;
  private accepted: { key: string; seenAt: number; at: number } | null = null;

  constructor(
    private readonly confirmHits = 2,
    private readonly confirmWindowMs = 700,
    private readonly releaseMs = 900,
    private readonly minGapMs = 250
  ) {}

  /** Vrátí kód, pokud se má teď přidat; jinak null. */
  push(code: string, now: number): string | null {
    const key = barcodeKey(code);
    if (!key) return null;

    if (this.accepted && this.accepted.key === key && now - this.accepted.seenAt < this.releaseMs) {
      this.accepted.seenAt = now;
      return null;
    }

    if (this.candidate && this.candidate.key === key && now - this.candidate.at <= this.confirmWindowMs) {
      this.candidate.hits += 1;
      this.candidate.at = now;
    } else {
      this.candidate = { key, hits: 1, at: now };
    }

    if (this.candidate.hits < this.confirmHits) return null;
    if (this.accepted && now - this.accepted.at < this.minGapMs) return null;

    this.accepted = { key, seenAt: now, at: now };
    this.candidate = null;
    return code;
  }

  /** Další kus stejného zboží hned (např. po ručním „+1“), bez čekání na odchod ze záběru. */
  reset(): void {
    this.candidate = null;
    this.accepted = null;
  }
}
