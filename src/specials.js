// Today's specials: a few example lookups that change every day.
//
// The pick depends only on the UTC date, so everyone sees the same specials
// and they change at 00:00 UTC. Each course walks through its own pool in a
// fixed shuffled order, so nothing repeats within a course until the whole
// pool has been served.
//
// Run `npm run check-specials` after editing the pool to make sure every
// entry still returns data.

export const COURSES = [
  {
    name: 'Starter',
    picks: 1,
    // Everyday map features that taginfo knows well.
    items: [
      ['amenity=bench', 'The humble bench, and everything mappers say about it'],
      ['natural=tree', 'Leaf it to the mappers'],
      ['highway=street_lamp', 'Lit, in every sense'],
      ['amenity=drinking_water', 'A refreshing palate cleanser'],
      ['leisure=playground', 'Fun for the whole table'],
      ['amenity=post_box', 'Collected daily'],
      ['amenity=bicycle_parking', 'Racks of every kind'],
      ['tourism=viewpoint', 'Served with a view'],
      ['amenity=toilets', 'Freshly mapped facilities'],
      ['leisure=picnic_table', 'Al fresco dining'],
      ['amenity=waste_basket', 'For the scraps'],
      ['emergency=defibrillator', 'For when the meal gets too exciting'],
      ['man_made=water_tower', 'A tall glass of water'],
      ['tourism=artwork', 'Plated with care'],
      ['amenity=charging_station', 'Fully charged'],
      ['historic=memorial', 'A house classic'],
    ],
  },
  {
    name: 'Main',
    picks: 2,
    // Food and drink, naturally.
    items: [
      ['cuisine=pizza', 'A slice of the map'],
      ['cuisine=ramen', 'Slurp-worthy tagging'],
      ['cuisine=sushi', 'Rolled fresh daily'],
      ['cuisine=mexican', 'Spice up your tagging'],
      ['cuisine=burger', 'Stacked high with tags'],
      ['cuisine=kebab', 'Late-night favourite'],
      ['cuisine=fish_and_chips', 'Wrapped in tags'],
      ['cuisine=bubble_tea', 'Tapioca on the side'],
      ['amenity=ice_cream', 'Two scoops of data'],
      ['amenity=cafe', 'Bottomless coffee'],
      ['amenity=pub', 'Pull up a stool'],
      ['amenity=biergarten', 'Prost!'],
      ['amenity=food_court', 'A little of everything'],
      ['shop=bakery', 'Fresh out of the oven'],
      ['shop=cheese', 'Aged to perfection'],
      ['shop=butcher', 'Prime cuts'],
      ['shop=pastry', 'Layered and flaky'],
      ['shop=deli', 'Sliced to order'],
      ['shop=chocolate', 'Rich and dark'],
      ['shop=coffee', 'Freshly roasted'],
      ['shop=wine', 'Pairs well with everything'],
      ['shop=greengrocer', 'Five a day'],
      ['craft=brewery', 'Brewed on site'],
      ['craft=winery', 'A fine vintage'],
      ['amenity=marketplace', "Farmers' market fresh"],
      ['diet:vegan', 'Plant-based tagging'],
      ['outdoor_seating', 'Weather permitting'],
      ['drive_through', 'Order at the window'],
    ],
  },
  {
    name: 'Side',
    picks: 1,
    // Rarer tags; most are too rare for taginfo's combinations, so QLever cooks them.
    items: [
      ['mimics=chimney', 'Cell towers dressed up as chimneys'],
      ['mimics=flagpole', 'Masts in their Sunday best'],
      ['mimics', 'Things pretending to be other things'],
      ['mascot', "Who's that waving at the door?"],
      ['amenity=give_box', 'Take one, leave one'],
      ['amenity=public_bookcase', 'Food for thought'],
      ['man_made=dovecote', 'A coop with a view'],
      ['man_made=beehive', 'Local honey'],
      ['man_made=windmill', 'Stone-ground'],
      ['man_made=lighthouse', 'Guiding you to dinner'],
      ['man_made=cairn', 'Stacked by hand'],
      ['leisure=bird_hide', 'Quiet, please'],
      ['amenity=hunting_stand', 'Locally sourced'],
      ['amenity=bbq', 'Flame-grilled'],
      ['amenity=clock', 'Is it dinner time yet?'],
      ['historic=milestone', 'Not far now'],
      ['historic=wayside_cross', 'A roadside stop'],
      ['amenity=parcel_locker', 'Delivery, sort of'],
      ['amenity=kneipp_water_cure', 'A bracing dip'],
      ['leisure=disc_golf_course', 'Frisbee with a side of golf'],
    ],
  },
  {
    name: 'Combination platter',
    picks: 1,
    // Several terms at once, which always goes to QLever. Keep these to
    // combinations with well under ~50k objects: bigger ones (like
    // amenity=restaurant + cuisine=pizza) take 6-11s before the table shows.
    items: [
      ['amenity=fast_food + cuisine=fish_and_chips', 'Wrapped in newspaper'],
      ['amenity=ice_cream + diet:vegan=yes', 'Dairy-free scoops'],
      ['amenity=pub + microbrewery=yes', 'Brewed out back'],
      ['amenity=restaurant + diet:vegan=only', 'Strictly plants'],
      ['amenity=vending_machine + vending=pizza', 'Pizza, automated'],
      ['amenity=vending_machine + vending=eggs', 'Farm-fresh, coin-operated'],
      ['amenity=bench + memorial=bench', 'Dedicated seating'],
      ['amenity=drinking_water + bottle=yes', 'Refill station'],
      ['leisure=picnic_table + covered=yes', 'Rain or shine'],
      ['man_made=mast + mimics', 'Towers in disguise'],
      ['shop=bakery + organic=yes', 'Organic sourdough'],
      ['amenity=cafe + cuisine=ice_cream', 'Coffee and a cone'],
    ],
  },
];

export const DAY_MS = 86_400_000;

// Whole days since 1970-01-01 UTC.
export function dayNumber(date = new Date()) {
  return Math.floor(date.getTime() / DAY_MS);
}

// Small deterministic PRNG (mulberry32) and string hash, so the shuffled
// order of each course is fixed for a given pool.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function shuffled(items, seedText) {
  const rand = mulberry32(hashString(seedText));
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// The specials for a given date: [{ q, note, course }], one course after another.
export function specialsFor(date = new Date(), courses = COURSES) {
  const day = dayNumber(date);
  return courses.flatMap((course) => {
    const order = shuffled(course.items, course.name);
    const n = order.length;
    return Array.from({ length: Math.min(course.picks, n) }, (_, i) => {
      const [q, note] = order[(day * course.picks + i) % n];
      return { q, note, course: course.name };
    });
  });
}
