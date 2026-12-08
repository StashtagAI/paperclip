// Fictional stash for landing-page screenshots. Every business name, post URL and person is invented.
const USER_ID = '7d3f1c2a-5b8e-4f60-9a1d-2c4e6b8a0f13';
const USER_EMAIL = 'you@example.com';

// "Now" for the shots: Tue Dec 8 2026, 6:30 PM in Denver (MST, UTC-7).
const NOW = new Date('2026-12-09T01:30:00Z');
const ago = (hours) => new Date(NOW.getTime() - hours * 3600e3).toISOString();

// Every day 11 AM - 10 PM (or the given hours), as place-details stores it.
function hours(open = 11, close = 22) {
  const periods = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    open: { day, hour: open, minute: 0 },
    close: { day, hour: close, minute: 0 },
  }));
  const fmt = (h) => `${h % 12 || 12}:00 ${h < 12 ? 'AM' : 'PM'}`;
  const weekday = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map(
    (d) => `${d}: ${fmt(open)} – ${fmt(close)}`,
  );
  return { periods, weekday, utc_offset_minutes: -420 };
}

const categories = [
  { id: 'cat-eats-rest', kind: 'eats', name: 'Restaurants' },
  { id: 'cat-eats-cafe', kind: 'eats', name: 'Cafés' },
  { id: 'cat-travel-pt', kind: 'travel', name: 'Portugal' },
  { id: 'cat-rec-dinner', kind: 'recipes', name: 'Dinners' },
  { id: 'cat-do-weekend', kind: 'do', name: 'Weekend' },
  { id: 'cat-shop-kitchen', kind: 'shop', name: 'Kitchen' },
  { id: 'cat-watch-books', kind: 'watch', name: 'Books' },
];

const lists = [
  { id: 'a1b2c3d4-0000-4000-8000-000000000001', category_id: 'cat-eats-rest', name: 'Denver', tags: ['#denver', '#datenight', '#brunch', '#cheapeats', '#pizza'] },
  { id: 'a1b2c3d4-0000-4000-8000-000000000002', category_id: 'cat-eats-cafe', name: 'Denver', tags: ['#coffee'] },
  { id: 'a1b2c3d4-0000-4000-8000-000000000003', category_id: 'cat-travel-pt', name: 'Lisbon', tags: ['#lisbon', '#travel'] },
  { id: 'a1b2c3d4-0000-4000-8000-000000000004', category_id: 'cat-rec-dinner', name: 'Weeknight', tags: ['#weeknight', '#dinner'] },
  { id: 'a1b2c3d4-0000-4000-8000-000000000005', category_id: 'cat-do-weekend', name: 'Colorado', tags: [] },
  { id: 'a1b2c3d4-0000-4000-8000-000000000006', category_id: 'cat-shop-kitchen', name: 'Cookware', tags: [] },
  { id: 'a1b2c3d4-0000-4000-8000-000000000007', category_id: 'cat-watch-books', name: 'To read', tags: [] },
];
const [L_REST, L_CAFE, L_LISBON, L_RECIPES, L_DO, L_SHOP, L_BOOKS] = lists.map((l) => l.id);

const GOCHUJANG = 'Crispy gochujang chicken';
const ORZO = 'Lemony orzo with burrata';
const SALMON = 'Miso butter salmon';

const recipeDetails = {
  [GOCHUJANG]: {
    ingredients: [
      '2 lb boneless chicken thighs',
      '1/2 cup cornstarch',
      '3 tbsp gochujang',
      '2 tbsp honey',
      '1 tbsp soy sauce',
      '1 tbsp rice vinegar',
      '3 cloves garlic, grated',
      '2 green onions, sliced',
      '1 tbsp toasted sesame seeds',
    ],
    steps: [
      'Cut the chicken into bite-size pieces, toss with salt and the cornstarch.',
      'Fry in a shallow layer of oil for 5–6 minutes, turning, until deep golden and crisp.',
      'Whisk the gochujang, honey, soy sauce, rice vinegar and garlic in a wide pan and simmer for 1 minute.',
      'Add the chicken and toss until every piece is glossy.',
      'Top with the green onions and sesame seeds; serve with rice.',
    ],
  },
  [ORZO]: {
    ingredients: [
      '1 1/2 cups orzo',
      '2 cloves garlic, minced',
      '1 lemon, zested and juiced',
      '2 cups baby spinach',
      '1/4 cup parmesan, grated',
      '2 tbsp olive oil',
      '1 ball burrata',
    ],
    steps: [
      'Toast the orzo in the olive oil for 2 minutes, then cook it like risotto with hot stock.',
      'Stir in the garlic, lemon zest and spinach until wilted.',
      'Finish with lemon juice and parmesan; tear the burrata over the top.',
    ],
  },
  [SALMON]: {
    ingredients: ['2 salmon fillets', '2 tbsp white miso', '2 tbsp butter, softened', '1 tbsp honey', '1 lime'],
    steps: ['Mash the miso, butter and honey.', 'Spread over the salmon and roast at 425°F for 10 minutes.', 'Squeeze over the lime.'],
  },
};

const capture = { name: 'capture', address: 'places_lookup', lat: 'places_lookup' };

const links = [
  {
    id: 'b0000000-0000-4000-8000-000000000001',
    url: 'https://www.instagram.com/p/DFq7nVxR2kA/',
    platform: 'instagram',
    tags: ['#brunch', '#denver'],
    created_at: ago(5),
    caption: '5 Denver spots we keep going back to',
    raw_content: {
      caption: '5 Denver spots we keep going back to 🍳🌮 #brunch #datenight #denver',
      item_sources: { 'Juniper & Rye': capture, 'Casa Ocotillo': capture },
    },
  },
  {
    id: 'b0000000-0000-4000-8000-000000000002',
    url: 'https://www.tiktok.com/t/ZT9kQm4Lp/',
    platform: 'tiktok',
    tags: ['#cheapeats', '#denver'],
    created_at: ago(30),
    caption: 'Best cheap eats in Denver under $15',
    raw_content: {
      caption: 'Best cheap eats in Denver under $15 #cheapeats',
      item_sources: { 'Pho Larimer': capture, 'Ember & Oak Pizza': capture },
    },
  },
  {
    id: 'b0000000-0000-4000-8000-000000000003',
    url: 'https://www.instagram.com/p/DEw2hTc9sLm/',
    platform: 'instagram',
    tags: ['#datenight'],
    created_at: ago(70),
    caption: 'The tasting menu worth booking ahead',
    raw_content: { item_sources: { 'Saffron Room': capture } },
  },
  {
    id: 'b0000000-0000-4000-8000-000000000004',
    url: 'https://pin.it/4hQx8NmRt',
    platform: 'pinterest',
    tags: ['#weeknight', '#dinner'],
    created_at: ago(2),
    caption: 'Crispy gochujang chicken',
    raw_content: {
      item_sources: { [GOCHUJANG]: { name: 'capture' } },
      recipe_details: { [GOCHUJANG]: recipeDetails[GOCHUJANG] },
    },
  },
  {
    id: 'b0000000-0000-4000-8000-000000000005',
    url: 'https://www.instagram.com/p/DDk5pZr1wQe/',
    platform: 'instagram',
    tags: ['#weeknight'],
    created_at: ago(96),
    caption: 'Lemony orzo with burrata',
    raw_content: {
      item_sources: { [ORZO]: { name: 'capture' }, [SALMON]: { name: 'capture' } },
      recipe_details: { [ORZO]: recipeDetails[ORZO], [SALMON]: recipeDetails[SALMON] },
    },
  },
  {
    id: 'b0000000-0000-4000-8000-000000000006',
    url: 'https://www.tiktok.com/t/ZT9kRb7Wx/',
    platform: 'tiktok',
    tags: ['#lisbon', '#travel'],
    created_at: ago(20),
    caption: 'Lisbon in 3 days: where to eat and what to see',
    raw_content: {
      item_sources: {
        'Pastelaria Azulejo': { name: 'capture', address: 'places_lookup', lat: 'places_lookup' },
        'Miradouro de Santa Luzia': { name: 'capture', address: 'places_lookup', lat: 'places_lookup' },
        'Tasca Velha do Castelo': { name: 'capture', address: 'places_lookup', lat: 'places_lookup' },
        'Casa Ribeira Rooftop': { name: 'capture', address: 'places_lookup', lat: 'places_lookup' },
      },
    },
  },
  {
    id: 'b0000000-0000-4000-8000-000000000007',
    url: 'https://www.tiktok.com/t/ZT9kPa2Cv/',
    platform: 'tiktok',
    tags: ['#weekend'],
    created_at: ago(8),
    caption: 'Date ideas that are not dinner',
    raw_content: { item_sources: { 'Pottery night': { name: 'capture' }, 'Hot springs soak': { name: 'capture' } } },
  },
  {
    id: 'b0000000-0000-4000-8000-000000000008',
    url: 'https://pin.it/7cVn2KqYs',
    platform: 'pinterest',
    tags: ['#coffee'],
    created_at: ago(140),
    caption: 'Cosy cafés to work from',
    raw_content: { item_sources: { 'Kettle & Crumb': capture, 'Second Sip Coffee': capture } },
  },
  {
    id: 'b0000000-0000-4000-8000-000000000009',
    url: 'https://www.instagram.com/p/DCy8mWn4tHu/',
    platform: 'instagram',
    tags: ['#kitchen'],
    created_at: ago(200),
    caption: 'The pan I use every day',
    raw_content: { item_sources: { 'Carbon steel wok': { name: 'capture' } } },
  },
  {
    id: 'b0000000-0000-4000-8000-000000000010',
    url: 'https://www.tiktok.com/t/ZT9kMx5Fd/',
    platform: 'tiktok',
    tags: ['#booktok'],
    created_at: ago(260),
    caption: 'Books I could not put down this year',
    raw_content: { item_sources: { 'The Salt Orchard': { name: 'capture' } } },
  },
];
const linkByName = (n) => links.find((l) => Object.keys(l.raw_content.item_sources ?? {}).includes(n));

let n = 0;
function item(list_id, name, description, extra = {}) {
  n += 1;
  const link = linkByName(name);
  return {
    id: `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    list_id,
    link_id: link ? link.id : null,
    name,
    description,
    address: null,
    lat: null,
    lng: null,
    tags: [],
    edited_at: null,
    done_at: null,
    favorited_at: null,
    note: '',
    rating: null,
    google_rating: null,
    google_rating_count: null,
    opening_hours: null,
    created_at: link ? link.created_at : ago(300),
    ...extra,
  };
}

const items = [
  // Eats › Restaurants › Denver
  item(L_REST, 'Juniper & Rye', 'Wood-fired brunch; get the cardamom bun and the hash.', {
    address: '2915 Larimer St, Denver, CO 80205',
    lat: 39.7616,
    lng: -104.9823,
    tags: ['#brunch'],
    favorited_at: ago(4),
    google_rating: 4.7,
    google_rating_count: 1284,
    opening_hours: hours(8, 15),
  }),
  item(L_REST, 'Casa Ocotillo', 'Mezcal flights and blue corn tetelas on a candlelit patio.', {
    address: '3301 Tejon St, Denver, CO 80211',
    lat: 39.7636,
    lng: -105.0112,
    tags: ['#datenight'],
    google_rating: 4.6,
    google_rating_count: 912,
    opening_hours: hours(16, 23),
    created_at: ago(5.1),
  }),
  item(L_REST, 'Pho Larimer', 'Oxtail pho and crispy imperial rolls, open late.', {
    address: '2135 Larimer St, Denver, CO 80205',
    lat: 39.7553,
    lng: -104.9905,
    tags: ['#cheapeats'],
    done_at: ago(48),
    rating: 5,
    google_rating: 4.5,
    google_rating_count: 2310,
    opening_hours: hours(11, 22),
  }),
  item(L_REST, 'Ember & Oak Pizza', 'Charred Neapolitan crust; the hot honey pie is the one.', {
    address: '1201 E 13th Ave, Denver, CO 80218',
    lat: 39.7369,
    lng: -104.9719,
    tags: ['#pizza'],
    google_rating: 4.6,
    google_rating_count: 743,
    opening_hours: hours(12, 22),
    created_at: ago(30.1),
  }),
  item(L_REST, 'Saffron Room', 'Seven-course tasting menu. Book three weeks out.', {
    address: '1745 Wazee St, Denver, CO 80202',
    lat: 39.7529,
    lng: -104.9972,
    tags: ['#datenight'],
    google_rating: 4.8,
    google_rating_count: 506,
    opening_hours: hours(17, 22),
  }),
  // Eats › Cafés › Denver
  item(L_CAFE, 'Kettle & Crumb', 'Sourdough toast and quiet tables to work from.', {
    address: '3500 Navajo St, Denver, CO 80211',
    lat: 39.7666,
    lng: -105.0040,
    google_rating: 4.6,
    google_rating_count: 388,
    opening_hours: hours(7, 15),
  }),
  item(L_CAFE, 'Second Sip Coffee', 'Single-origin pour-overs and a sunny window bar.', {
    address: '1550 Platte St, Denver, CO 80202',
    lat: 39.7590,
    lng: -105.0080,
    google_rating: 4.5,
    google_rating_count: 271,
    opening_hours: hours(7, 16),
    created_at: ago(140.1),
  }),
  // Travel › Portugal › Lisbon
  item(L_LISBON, 'Pastelaria Azulejo', 'Pastéis de nata warm from the oven, eat them standing.', {
    address: 'R. da Prata 112, 1100-416 Lisboa',
    lat: 38.7105,
    lng: -9.1371,
    tags: ['#lisbon'],
  }),
  item(L_LISBON, 'Miradouro de Santa Luzia', 'Tiled viewpoint over Alfama; go at sunset.', {
    address: 'Largo Santa Luzia, 1100-487 Lisboa',
    lat: 38.7118,
    lng: -9.1303,
    created_at: ago(20.1),
  }),
  item(L_LISBON, 'Tasca Velha do Castelo', 'Grilled sardines and fado on Thursday nights.', {
    address: 'R. de Santa Cruz do Castelo 7, 1100-129 Lisboa',
    lat: 38.7136,
    lng: -9.1335,
    created_at: ago(20.2),
  }),
  item(L_LISBON, 'Casa Ribeira Rooftop', 'Vinho verde with a view of the river.', {
    address: 'Cais do Sodré, 1200-450 Lisboa',
    lat: 38.7067,
    lng: -9.1448,
    created_at: ago(20.3),
  }),
  // Recipes › Dinners › Weeknight
  item(L_RECIPES, GOCHUJANG, 'Sticky, spicy and crunchy. 30 minutes start to finish.', { tags: ['#weeknight'], favorited_at: ago(1) }),
  item(L_RECIPES, ORZO, 'One pot, bright and creamy.', { done_at: ago(60) }),
  item(L_RECIPES, SALMON, 'Ten minutes in the oven.', { created_at: ago(96.1) }),
  // Do › Weekend › Colorado
  item(L_DO, 'Pottery night', 'Two-hour beginner class, BYO wine.', { tags: ['#datenight'] }),
  item(L_DO, 'Hot springs soak', 'Leave early to beat the crowds; bring sandals.', { created_at: ago(8.1) }),
  // Shop › Kitchen › Cookware
  item(L_SHOP, 'Carbon steel wok', '14-inch, flat bottom, works on any stove.'),
  // Watch & read › Books › To read
  item(L_BOOKS, 'The Salt Orchard', 'A slow-burn family saga set on the coast.'),
];

const SHARED_TOKEN = 'k7Qm2xVb9TnR4pLw';

const sharedWithMe = [
  {
    token: SHARED_TOKEN,
    kind: 'travel',
    category: 'Japan',
    list: 'Kyoto',
    shared_by: 'Maya',
    item_count: 5,
    shared_at: ago(26),
    seen_at: ago(25),
  },
  {
    token: 'p3Hs8dKw1YcN6zQa',
    kind: 'eats',
    category: 'Restaurants',
    list: 'Boulder',
    shared_by: 'Theo',
    item_count: 7,
    shared_at: ago(120),
    seen_at: ago(119),
  },
  {
    token: 'r9Lt4mBx2WfJ7vEe',
    kind: 'recipes',
    category: 'Baking',
    list: 'Holiday cookies',
    shared_by: 'Sam',
    item_count: 4,
    shared_at: ago(300),
    seen_at: ago(299),
  },
];

const sharedList = {
  kind: 'travel',
  category: 'Japan',
  list: 'Kyoto',
  tags: ['#kyoto', '#japan'],
  items: [
    {
      name: 'Kissa Hoshizora',
      description: 'Retro coffee house with thick toast and siphon coffee.',
      address: 'Sanjo-dori, Nakagyo-ku, Kyoto',
      lat: 35.0089,
      lng: 135.7681,
      tags: [],
      source_url: 'https://www.instagram.com/p/DFa1kLm8QzE/',
      platform: 'instagram',
    },
    {
      name: 'Bamboo grove at dawn',
      description: 'Arrive before 7 AM to have the path almost to yourself.',
      address: 'Arashiyama, Ukyo-ku, Kyoto',
      lat: 35.0170,
      lng: 135.6713,
      tags: [],
      source_url: 'https://www.tiktok.com/t/ZT9kHq3Ns/',
      platform: 'tiktok',
    },
    {
      name: 'Udon Komorebi',
      description: 'Hand-cut udon in a dashi you will think about for weeks.',
      address: 'Gion, Higashiyama-ku, Kyoto',
      lat: 35.0037,
      lng: 135.7788,
      tags: [],
      source_url: 'https://www.tiktok.com/t/ZT9kHq3Ns/',
      platform: 'tiktok',
    },
    {
      name: 'Nishiki market tasting walk',
      description: 'Tamagoyaki, pickles and soy-glazed mochi, all on one street.',
      address: 'Nishiki-koji, Nakagyo-ku, Kyoto',
      lat: 35.005,
      lng: 135.7649,
      tags: [],
      source_url: 'https://pin.it/2bWq6TzLk',
      platform: 'pinterest',
    },
    {
      name: 'Teahouse Shizuka',
      description: 'Matcha and wagashi in a garden room. Book a morning slot.',
      address: 'Higashiyama-ku, Kyoto',
      lat: 34.9967,
      lng: 135.7808,
      tags: [],
      source_url: 'https://www.instagram.com/p/DFa1kLm8QzE/',
      platform: 'instagram',
    },
  ],
};

const plan = {
  plan: 'free',
  source: null,
  expires_at: null,
  stashes_used: 12,
  stash_limit: 30,
  free_stash_limit: 30,
  resets_at: '2027-01-01T00:00:00Z',
  shared_lists: 0,
  shared_list_limit: 1,
  free_shared_list_limit: 1,
  custom_organization: false,
};

module.exports = {
  USER_ID,
  USER_EMAIL,
  NOW,
  categories,
  lists,
  links,
  items,
  sharedWithMe,
  sharedList,
  SHARED_TOKEN,
  plan,
  ids: { L_REST, L_CAFE, L_LISBON, L_RECIPES, L_DO, L_SHOP, L_BOOKS },
  names: { GOCHUJANG, ORZO, SALMON },
};
