/** Household categories (see architecture). UI text is Dutch. */
export const CATEGORIES = [
  'Wonen',
  'Boodschappen',
  'Vervoer',
  'Zorg',
  'Verzekeringen',
  'Abonnementen',
  'Vrije tijd',
  'Kinderen/gezin',
  'Giften',
  'Inkomen',
  'Sparen',
] as const;

/** Tax (IB) tags. Categories are for the household view, tags for the tax return. */
export const IB_TAGS = [
  'ib-gift',
  'ib-zorgkosten',
  'ib-hypotheekrente',
  'ib-lijfrente',
  'ib-alimentatie',
  'ib-box3-rente',
  'ib-dividend',
  'ib-dividendbelasting',
  // Net salary received (recognised from the bank). For the overview and a check against the annual
  // statement only: the return needs the fiscal wage from the jaaropgave, not the net amount.
  'ib-loon',
] as const;
export type IbTag = (typeof IB_TAGS)[number];

export function isIbTag(t: string): t is IbTag {
  return (IB_TAGS as readonly string[]).includes(t);
}

/** Rule group in Firefly that holds the rules created from the review queue ("altijd zo"). */
export const APP_RULE_GROUP_TITLE = 'Huishoudboekje-app';
