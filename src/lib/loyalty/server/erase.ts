import 'server-only';
import { FieldValue } from 'firebase-admin/firestore';
import { cardsCol, col, db, nowIso, programRef, type CardDoc } from './core';
import { dropProgramCache } from './programs';

/** Smaže dokumenty dotazu po dávkách. */
async function drop(q: FirebaseFirestore.Query) {
  for (;;) {
    const s = await q.limit(400).get();
    if (s.empty) return;
    const b = db.batch();
    s.docs.forEach((d) => b.delete(d.ref));
    await b.commit();
    if (s.size < 400) return;
  }
}

/**
 * Smazání účtu podniku: zmizí programy i údaje jejich zákazníků (Podmínky věrnostních karet 8.2).
 * Zákazníkovi zůstane jeho účet a karty jiných obchodů. Adresa zůstává obsazená, aby si ji nemohl vzít
 * někdo jiný a přivést k sobě lidi ze starých vytištěných QR kódů.
 */
export async function eraseProgramsOf(uid: string): Promise<number> {
  const programs = await col.programs().where('ownerUid', '==', uid).get();
  for (const p of programs.docs) {
    const pid = p.id;
    await programRef(pid).update({ status: 'archived', updatedAt: nowIso() });
    dropProgramCache(pid);
    let cursor = '';
    for (;;) {
      let q: FirebaseFirestore.Query = cardsCol(pid).orderBy('id').limit(200);
      if (cursor) q = q.startAfter(cursor);
      const page = await q.get();
      const ids = [...new Set(page.docs.map((d) => (d.data() as CardDoc).customerId).filter((x): x is string => !!x))];
      await Promise.allSettled(ids.map((id) => col.customers().doc(id).update({ [`cards.${pid}`]: FieldValue.delete() })));
      if (page.size < 200) break;
      cursor = page.docs[page.size - 1].id;
    }
    for (const c of [col.codes(), col.assets(), col.claims(), col.consents(), col.events(), col.footprints()]) await drop(c.where('programId', '==', pid));
    await db.recursiveDelete(programRef(pid));
  }
  return programs.size;
}
