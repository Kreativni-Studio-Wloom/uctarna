export type OptionGroup = { id: string; name: string; ids: string[]; min: number; max: number };
export type Dish = { allExtras?: boolean; groups: string[]; allergens: number[]; info: string };
export type MenuRules = {
  sections: string[];
  order?: string[];
  groups: OptionGroup[];
  dishes: Record<string, Dish>;
};
export const allergens = [
  'Obiloviny obsahující lepek',
  'Korýši',
  'Vejce',
  'Ryby',
  'Arašídy',
  'Sója',
  'Mléko',
  'Skořápkové plody',
  'Celer',
  'Hořčice',
  'Sezam',
  'Oxid siřičitý a siřičitany',
  'Vlčí bob',
  'Měkkýši',
];
export const allergenText = (values: number[]) => values.map((n) => n + ' · ' + allergens[n - 1]).join(', ');
export const defaultMenu: MenuRules = {
  sections: ['Předkrmy', 'Polévky', 'Hlavní jídla', 'Saláty', 'Dezerty', 'Nápoje'],
  groups: ['Přílohy', 'Omáčky', 'Navíc'].map((name, i) => ({
    id: 'group' + i,
    name,
    ids: [],
    min: 0,
    max: i ? 3 : 1,
  })),
  dishes: {},
};
// Undefined keeps the previous selection of all extras for dishes without rules.
export function optionsFor(rules: MenuRules | undefined, product: string) {
  const dish = rules?.dishes[product];
  if (!dish || dish.allExtras) return undefined;
  return rules?.groups.filter((g) => dish.groups.includes(g.id));
}
export function choiceError(groups: OptionGroup[] | undefined, extras: string[]) {
  if (extras.length > 15) return 'Vyberte nejvýše 15 doplňků.';
  if (!groups) return '';
  if (extras.some((id) => !groups.some((g) => g.ids.includes(id)))) return 'Odeberte nepovolený doplněk.';
  for (const g of groups) {
    const n = extras.filter((id) => g.ids.includes(id)).length;
    if (n < g.min || n > g.max)
      return g.name + ' · vyberte ' + (g.min === g.max ? g.min : g.min + ' až ' + g.max) + ' ks.';
  }
  return '';
}

export function menuOrder(rules?: MenuRules) {
  const ranks = new Map(rules?.order?.map((id, i) => [id, i]));
  return (a: { id: string; name: string }, b: { id: string; name: string }) =>
    (ranks.get(a.id) ?? ranks.size) - (ranks.get(b.id) ?? ranks.size) || a.name.localeCompare(b.name, 'cs');
}

export function menuChoiceError(rules: MenuRules, menu: { id: string; name: string }[] = []) {
  const groups = new Map(rules.groups.map((g) => [g.id, g]));
  const names = new Map(menu.map((m) => [m.id, m.name]));
  for (const [id, dish] of Object.entries(rules.dishes)) {
    const item = names.get(id) ?? 'Položka';
    const used = new Map<string, string>();
    let required = 0;
    if (new Set(dish.groups).size !== dish.groups.length) return item + ' · Skupina se opakuje.';
    for (const groupId of dish.groups) {
      const group = groups.get(groupId);
      if (!group) return item + ' · Zkontrolujte vybrané skupiny.';
      required += group.min;
      if (required > 15) return item + ' · Celkem lze vyžadovat nejvýše 15 doplňků.';
      for (const extra of group.ids) {
        const previous = used.get(extra);
        if (previous)
          return (
            item +
            ' · ' +
            (names.get(extra) ?? 'Doplněk') +
            ' je ve více skupinách (' +
            previous +
            ', ' +
            group.name +
            '). Ponechte ho jen v jedné.'
          );
        used.set(extra, group.name);
      }
    }
  }
  return '';
}
