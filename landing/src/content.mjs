// Page copy. The visible page, the JSON-LD and llms.txt are all built from this file, so the FAQ that
// search engines and LLMs quote always matches what visitors see. Plain text only: no HTML.

import { readFileSync } from 'node:fs';

// The waitlist copy (and its FAQ entry) depends on which store listings are live.
const config = JSON.parse(readFileSync(new URL('../site.config.json', import.meta.url), 'utf8'));
const missing = [!config.appStore.url && 'the App Store', !config.googlePlay.url && 'Google Play'].filter(Boolean);
/** Store names still to launch, e.g. "the App Store and Google Play". Empty once both listings are live. */
export const comingSoon = missing.join(' and ');

// Every visible string on the home page lives here, so a translation is one more copy of this file (HAN-196).
// Only claim what the app does today: check the app (src/, docs/premium.md, docs/capture.md) before adding a feature.

export const title = 'StashtagAI: save Instagram, TikTok and Pinterest posts as organized lists';

export const description =
  'StashtagAI turns the Instagram, TikTok and Pinterest posts you save into organized lists, like Restaurants › ' +
  'Denver, with places on a map, recipes written out and lists you can share. Free to start on iPhone and Android.';

export const tagline = 'Save the post. Get the list.';

export const valueProp =
  'Share an Instagram, TikTok or Pinterest post to StashtagAI and it becomes an organized list, like Restaurants › ' +
  'Denver, with every place, recipe or idea from the post ready to use.';

/** The short line under the hero's call to action. Each claim must stay true: see docs/premium.md and the Privacy Policy. */
export const trust = ['Free to start', 'No card needed', 'We never sell your data'];

export const nav = {
  label: 'Main',
  menu: 'Menu',
  links: [
    { href: '#features', label: 'Features' },
    { href: '#how', label: 'How it works' },
    { href: '#faq', label: 'FAQ' },
  ],
  /** The nav's call to action: the first live store, or the waitlist form while none is. */
  waitlist: 'Join the waitlist',
  download: 'Get the app',
};

export const headings = {
  how: 'How it works',
  howIntro: 'From “I need to go there” to a plan, in four taps.',
  features: 'What StashtagAI does',
  compare: 'StashtagAI vs. the usual ways to save',
  plans: 'Free to start. 🎁',
  faq: 'Questions and answers',
  cta: 'Turn your saved posts into plans. 🚀',
  ctaText: 'Stop losing the good stuff in your saved folder.',
};

/** The app's category names, as in KIND_LABELS (../src/lib/types.ts); check.mjs keeps the two in step. */
export const categories = ['Eats', 'Travel', 'Recipes', 'Do', 'Shop', 'Watch & read'];

/** Names the app no longer uses. check.mjs fails if one shows up on the site. */
export const retiredCategories = ['Trips'];

/** The hero's phone screenshot (public/assets/shots/, see og/shots.mjs). `alt` must describe exactly what it shows. */
export const hero = {
  shot: 'home',
  alt:
    'The StashtagAI home screen, Your stash: a search box above tiles for Eats, Travel, Recipes, Do, Shop and ' +
    'Watch & read, a Shared with me row with 3 lists, and a Stash a link button.',
};

export const steps = [
  {
    emoji: '👀',
    title: 'Spot a post',
    text: 'A restaurant, a trip idea or a recipe on Instagram, TikTok or Pinterest.',
  },
  {
    emoji: '📤',
    title: 'Tap Share, then StashtagAI',
    text: 'Pick StashtagAI from the share sheet, or paste the link into the app.',
  },
  {
    emoji: '🗂️',
    title: 'It lands in the right list',
    text: 'StashtagAI reads the post and files each place, recipe or idea into a list such as Restaurants › Denver.',
  },
  {
    emoji: '📍',
    title: 'Find it when you need it',
    text: 'Search your lists, open one on a map, or share it with a friend.',
  },
];

/**
 * One section each, image alternating sides. `shot` is public/assets/shots/<shot>-{light,dark}.{avif,webp} and
 * `alt` must describe exactly what that screenshot shows.
 */
export const features = [
  {
    id: 'sorted',
    kind: 'eats',
    title: 'Your saves, sorted for you. ✨',
    text:
      'Every post lands in Eats, Travel, Recipes or Do, then in a list by type and city. No folders to make, and ' +
      'nothing to file by hand.',
    shot: 'home-recent',
    alt:
      'Recently stashed on the home screen: a gochujang chicken recipe from Pinterest, two Denver restaurants from ' +
      'Instagram, and a pottery night and a hot springs soak from TikTok, each filed under Recipes, Eats or Do ' +
      'with a tag. Above them, two Lisbon picks under Try this week.',
  },
  {
    id: 'map',
    kind: 'travel',
    title: 'Every list on a map. 📍',
    text:
      'Eats and Travel lists show each place as a pin, with directions in Apple Maps or Google Maps. Turn on nearby ' +
      'nudges and StashtagAI tells you when you are close to a place you saved.',
    shot: 'list',
    alt:
      'The Restaurants › Denver list: a map of Denver with five pins, tags such as #datenight and #brunch, 1 of 5 ' +
      'tried, and the first place, Casa Ocotillo, with its address and Google rating.',
  },
  {
    id: 'shared',
    kind: 'do',
    title: 'Plans you can share. 💌',
    text:
      'Share a list with friends or a partner, from a date-night shortlist to a whole trip. One tap adds it to ' +
      'their own stash.',
    shot: 'shared',
    alt:
      "A friend's shared list, Japan › Kyoto, with 5 places including Kissa Hoshizora, Bamboo grove at dawn and " +
      'Udon Komorebi, each with an address, above an Add to my stash button.',
  },
  {
    id: 'recipes',
    kind: 'recipes',
    title: 'The recipe, without rewinding. 🍳',
    text:
      'StashtagAI writes out the ingredients and steps from the post, and adds up one shopping list across the ' +
      'recipes you pick.',
    shot: 'recipe',
    alt:
      'The recipe for Crispy gochujang chicken, with an Add to shopping list box, nine ingredients and numbered ' +
      'steps.',
  },
  {
    id: 'sources',
    kind: 'eats',
    title: 'Instagram, TikTok and Pinterest. 📲',
    text:
      'Share a reel, a TikTok or a pin straight from the app you are in. StashtagAI keeps the details even if the ' +
      'post is deleted later.',
    shot: 'sources',
    alt:
      'A card for a saved TikTok post: Filed 2 items in Restaurants › Denver, a button to open the original post ' +
      'on TikTok, and the saved place Ember & Oak Pizza with its description and address.',
  },
];

/**
 * The comparison table. Columns after the first are the usual ways people save posts. Each cell is plain text, so the
 * table never relies on a tick or colour alone. Only claim what is true today, for us and for the others.
 */
export const compare = {
  caption:
    'How StashtagAI compares with the save button in Instagram, TikTok or Pinterest, a screenshot, and a notes app.',
  columns: ['StashtagAI', 'Saved posts', 'Screenshots', 'Notes app'],
  rows: [
    { label: 'Sorted into lists by type and city', cells: ['Yes, automatically', 'By hand', 'No', 'By hand'] },
    { label: 'Each place or recipe pulled out of the post', cells: ['Yes', 'No', 'No', 'You type it'] },
    { label: 'Places on a map, with directions', cells: ['Yes', 'No', 'No', 'No'] },
    { label: 'Search by name or #tag', cells: ['Yes', 'Varies by app', 'Some phones search photo text', 'Yes'] },
    { label: 'Shopping list from your recipes', cells: ['Yes', 'No', 'No', 'By hand'] },
    { label: 'Details kept if the post is deleted', cells: ['Yes', 'No', 'Yes, the image', 'Yes, what you typed'] },
    { label: 'Share a whole list with a friend', cells: ['Yes', 'Varies by app', 'One at a time', 'Yes'] },
  ],
};

/**
 * Free and Premium (HAN-132, docs/premium.md). The limits live in public.plan_limits; keep these in step if they change.
 * Premium is not on sale until the board confirms prices, so no price is shown: never add one here before it is live.
 */
export const plans = {
  intro: 'Everything you need to start is free. Premium is for people who stash a lot.',
  tiers: [
    {
      name: 'Free',
      price: 'Always free',
      note: 'No card needed.',
      perks: [
        '15 AI stashes a month',
        'Share up to 5 lists at a time',
        'Maps, search, recipes and shopping lists',
      ],
    },
    {
      name: 'Premium',
      price: 'Coming soon',
      note: 'The price will be shown in the app before you buy.',
      perks: [
        'Unlimited AI stashes (fair use applies)',
        'Share up to 100 lists at a time',
        'Export Eats and Travel lists to Google My Maps',
        'Everything in Free',
      ],
    },
  ],
};

export const faq = [
  {
    q: 'How do I save restaurants from Instagram?',
    a:
      'Open the Instagram post or reel, tap Share, and choose StashtagAI. StashtagAI finds every restaurant the post ' +
      'mentions and saves them to a list such as Eats › Restaurants › Denver, with addresses and a map.',
  },
  {
    q: 'Can I save TikTok videos to a list?',
    a:
      'Yes. Share the TikTok video to StashtagAI or paste its link. StashtagAI reads the caption and the text in the ' +
      'post, then files the places, recipes or ideas it finds into the right list.',
  },
  {
    q: 'Does StashtagAI work with Pinterest?',
    a:
      'Yes. Share a pin to StashtagAI, or paste its pin.it link, and it is filed like any other post. Single pins ' +
      'work today; whole boards and profiles do not.',
  },
  {
    q: 'How is this different from Instagram saved collections?',
    a:
      'Instagram collections save the post. StashtagAI saves what is in it: each restaurant, place or recipe becomes ' +
      'its own entry with details and a map pin, grouped by type and city, so you can find it without rewatching.',
  },
  {
    q: 'What happens if the creator deletes the post?',
    a:
      'Your stash keeps what StashtagAI pulled out of it: names, addresses, map pins, tags, ingredients and steps. ' +
      'The original photos and video stay on Instagram, TikTok or Pinterest, so those go when the post does.',
  },
  {
    q: 'Can StashtagAI pull a recipe out of a cooking video?',
    a:
      'Yes. It writes out the ingredients and steps from the post, and for an Instagram reel whose caption has no ' +
      'recipe it can use what is said in the video. Pick recipes and StashtagAI adds them up into one shopping list.',
  },
  {
    q: 'Can I see my saved places on a map?',
    a:
      'Yes. Every Eats and Travel list has a map with a pin for each place, and a tap on a pin gives directions in ' +
      'Apple Maps or Google Maps. Nearby nudges can also tell you when you are close to a place you saved.',
  },
  {
    q: 'Can I share a list with friends or a partner?',
    a:
      'Yes. Share any list with the people you choose by their email address. They sign in to StashtagAI to see the ' +
      'places and can add the list to their own stash. You can also share a single post with a link anyone can open.',
  },
  ...(comingSoon
    ? [
        {
          q: 'When can I download StashtagAI?',
          a:
            `StashtagAI is coming soon to ${comingSoon}. Join the launch waitlist on ${new URL(config.siteUrl).host} with your ` +
            'email address, and we will email you when it is available. We only use the address for that.',
        },
      ]
    : []),
  {
    q: 'Is StashtagAI free?',
    a:
      `StashtagAI ${missing.length === 2 ? 'will be' : 'is'} free to download on iPhone and Android, from the App ` +
      'Store and Google Play. The free plan ' +
      'includes 15 AI stashes a month and sharing up to 5 lists at a time, with no card needed. A Premium plan with ' +
      'unlimited stashes is coming, and its price will be shown in the app before you buy.',
  },
  {
    q: 'What does StashtagAI do with my data?',
    a:
      'It uses your saved posts and lists to run the app for you. StashtagAI does not sell your personal ' +
      'information or use it for third-party advertising, and you can delete your account and data at any time. ' +
      'The Privacy Policy has the details.',
  },
];

/** The launch waitlist form, shown in place of a store button until that listing is live (HAN-100). */
export const waitlist = {
  intro: `Coming soon to ${comingSoon}. Join the waitlist and we will email you when StashtagAI is out.`,
  emailLabel: 'Email address',
  platformLegend: 'Your phone (optional)',
  submit: 'Join the waitlist',
  note: 'We only use your email to tell you about the launch.',
  sending: 'Adding you to the waitlist…',
  done: "Thanks, you're on the list. We'll email you when StashtagAI is out.",
  invalid: 'Enter a complete email address, like name@example.com.',
  limited: 'Too many tries from this connection. Wait a few minutes, then try again.',
  failed: `Something went wrong and you were not added. Try again, or email ${config.contactEmail}.`,
  thanksTitle: "You're on the list",
  thanksText: `Thanks. We'll email you when StashtagAI is on ${comingSoon || 'the App Store and Google Play'}. That is the only thing we use your address for.`,
  tryAgainTitle: "We couldn't add you",
  tryAgainText:
    'Check that the email address is complete, like name@example.com. If it is, there may have been too many tries ' +
    'from this connection: wait a few minutes, then try again.',
};

/** Legal pages, built from the Markdown in ../legal so the store listings and the site share one copy. */
// Shared links (HAN-178): stashtag.ai/p/<token> and /s/<token> open in the app where it is installed. This page is
// what everyone else sees. It shows nothing from the post or list: that stays behind sign-in in the app.
export const sharedLinks = {
  p: {
    title: 'Someone shared a post with you',
    text: 'It opens in the StashtagAI app. If you have the app, open the post there.',
  },
  s: {
    title: 'Someone shared a list with you',
    text: 'It opens in the StashtagAI app. If you have the app, open the list there.',
  },
  open: 'Open in StashtagAI',
  getApp: "Don't have the app?",
  getAppName: 'Get StashtagAI',
};

export const legalPages = [
  { file: 'privacy-policy.md', slug: 'privacy', label: 'Privacy Policy' },
  { file: 'terms-of-service.md', slug: 'terms', label: 'Terms of Service' },
  { file: 'data-deletion.md', slug: 'data-deletion', label: 'Data Deletion' },
  { file: 'support.md', slug: 'support', label: 'Support' },
];
