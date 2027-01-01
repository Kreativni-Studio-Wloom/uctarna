if (
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID !== 'demo-uctarna-sandbox' ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8099'
)
  throw Error('Pouze pro lokální emulátory');
const admin = require('firebase-admin');
admin.initializeApp({ projectId: 'demo-uctarna-sandbox' });
const db = admin.firestore(),
  uid = 'demo',
  now = new Date(),
  store = db.doc('users/demo/stores/restaurace');
(async () => {
  const email = 'demo@example.com';
  if (
    !(await admin
      .auth()
      .getUser(uid)
      .catch((e) => {
        if (e.code !== 'auth/user-not-found') throw e;
      }))
  )
    await admin
      .auth()
      .createUser({ uid, email, emailVerified: true, password: 'Restaurace123!', displayName: 'Adam Demo' });
  if ((await store.collection('restaurant').doc('live').get()).exists) return;
  await db.doc('users/demo').set({ email, displayName: 'Adam Demo', createdAt: now, updatedAt: now });
  await db
    .doc('billing/demo')
    .set({ status: 'active', plan: 'month', until: new Date(Date.now() + 8640000000) });
  await store.set({
    name: 'U Modré růže',
    type: 'restaurant',
    createdAt: now,
    updatedAt: now,
    isActive: true,
    redirectToSumUp: false,
    tipsEnabled: true,
  });
  const products = [
    ['Svíčková', 249],
    ['Řízek s bramborem', 209],
    ['Caesar salát', 179],
    ['Rajčatová polévka', 65],
    ['Limonáda', 59],
    ['Espresso', 55],
    ['Plzeň', 69],
    ['Hranolky', 45],
    ['Šťouchané brambory', 39],
    ['Pepřová omáčka', 35],
    ['Tatarská omáčka', 25],
    ['Čokoládový dort', 95],
  ];
  for (const [i, [name, price]] of products.entries())
    await store
      .collection('products')
      .doc('p' + i)
      .set({
        name,
        price,
        category: [
          'Hlavní jídla',
          'Hlavní jídla',
          'Saláty',
          'Polévky',
          'Nápoje',
          'Nápoje',
          'Nápoje',
          'Přílohy',
          'Přílohy',
          'Omáčky',
          'Omáčky',
          'Dezerty',
        ][i],
        isExtra: i >= 7 && i <= 10,
        createdAt: now,
        updatedAt: now,
        soldCount: 0,
        isPopular: false,
      });
  const rooms = ['Hlavní sál', 'Zahrádka'].map((name, k) => ({
    id: 'r' + k,
    name,
    objects: Array.from({ length: 8 }, (_, i) => ({
      id: 't' + (i + 8 * k),
      type: ['square', 'round', 'long', 'oval'][i % 4],
      name: 'Stůl ' + (i + 1 + 8 * k),
      x: 165 + (i % 4) * 285,
      y: 200 + Math.floor(i / 4) * 340,
      w: i % 4 >= 2 ? 200 : 148,
      h: 145,
      angle: 0,
      seats: i % 4 >= 2 ? 6 : 4,
    })),
  }));
  const bills = [0, 2, 5].map((n, j) => ({
    id: 'bill' + n,
    table: 't' + n,
    waiter: uid,
    guests: 2 + j,
    created: Date.now() - 60000 * (3 + j),
    revision: 1,
    paying: j === 2,
    ...(j === 2 ? { payingAt: Date.now() - 120000 } : {}),
    lines: [n, 4].map((i, k) => ({
      itemId: 'l' + n + k,
      productId: 'p' + i,
      productName: products[i][0],
      price: products[i][1],
      quantity: 1,
      status: ['sent', 'ready', 'served'][j],
      station: i < 4 ? 'kitchen' : 'bar',
      round: 'order' + n,
      note: '',
      at: Date.now() - 180000,
      changed: Date.now(),
    })),
  }));
  await store
    .collection('restaurant')
    .doc('live')
    .set({
      rooms,
      bills,
      tickets: bills
        .slice(0, 2)
        .flatMap((b) => b.lines.map((line) => ({ table: b.table, bill: b.id, line }))),
      version: 1,
      wait: 15,
      bar: ['p4', 'p5', 'p6'],
      menuRules: {
        sections: ['Předkrmy', 'Polévky', 'Hlavní jídla', 'Saláty', 'Dezerty', 'Nápoje'],
        groups: [
          { id: 'side', name: 'Přílohy', min: 0, max: 1, ids: ['p7', 'p8'] },
          { id: 'sauce', name: 'Omáčky', min: 0, max: 3, ids: ['p9', 'p10'] },
          { id: 'extra', name: 'Navíc', min: 0, max: 3, ids: [] },
        ],
        dishes: Object.fromEntries(
          products.map((_, i) => [
            'p' + i,
            {
              groups: i === 1 ? ['side', 'sauce'] : i === 0 || i === 2 ? ['side'] : [],
              info: i === 1 ? 'V ceně je vařený brambor. Další přílohu lze přidat navíc.' : '',
              allergens: [
                [1, 7, 9, 10],
                [1, 3],
                [1, 3, 4, 7],
                [],
                [],
                [],
                [1],
                [],
                [7],
                [7],
                [3, 10],
                [1, 3, 7],
              ][i],
            },
          ]),
        ),
      },
    });
  console.log('demo ready');
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
