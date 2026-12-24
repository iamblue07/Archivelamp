// The map of the app: six places, each with a few views. Navigation and quick search read it.
export const PLACES = [
  { id: 'home', label: 'Overview', views: [['home', 'Overview', 'What is in this export']] },
  { id: 'about', label: 'About you', views: [
    ['profile', 'Profile and settings', 'Name, contact details, sign-up data, old bios, settings'], ['contacts', 'Synced contacts', 'Address book entries uploaded from your phone'],
    ['security', 'Places and devices', 'Logins, locations, IP addresses'], ['tracking', 'Companies and ads', 'Who reports your activity to Meta, and the ads you saw'], ['files', 'All files', 'Every file in the export, as it is']] },
  { id: 'people', label: 'People', views: [
    ['follow', 'Followers and following', 'Who follows you, who doesn’t follow back, blocked, requests'], ['circle', 'Most contact', 'People you exchange the most messages and likes with'],
    ['cleanup', 'Little contact', 'Accounts you follow but hardly interact with'], ['compare', 'Compare exports', 'Who unfollowed you between two exports']] },
  { id: 'chats', label: 'Messages', views: [
    ['messages', 'Conversations', 'Read and search every chat'], ['history', 'By person', 'How much you wrote with each person, and when'], ['open', 'Unanswered and requests', 'Open questions and message requests'],
    ['words', 'Words and emoji', 'What you write most often'], ['chatstats', 'Totals', 'Sent, received, calls, busiest chats']] },
  { id: 'activity', label: 'Activity', views: [
    ['likes', 'Likes', 'Liked posts, comments and stories, by account'], ['topics', 'Topics', 'Which subjects you like, save and hide'], ['saved', 'Saved', 'Saved posts and music'], ['replies', 'Comments', 'Comments, polls and answers'],
    ['searches', 'Searches', 'Searches and opened links'], ['watched', 'Viewed', 'Posts, reels and stories you saw'], ['feedback', 'Hidden', 'Posts and profiles you hid'], ['explore', 'All activity', 'Every kind of activity in one list']] },
  { id: 'timeline', label: 'Timeline', views: [
    ['calendar', 'Calendar', 'Everything on a given day'], ['years', 'By year', 'A summary of each year'], ['content', 'Your posts', 'Photos and videos you uploaded']] },
];
const EXTRA = { account: 'people', day: 'timeline', file: 'about', search: 'home' };
const PARENT = { day: 'calendar', file: 'files' };
export const placeOf = view => PLACES.find(p => p.views.some(v => v[0] === view)) || PLACES.find(p => p.id === EXTRA[view]) || PLACES[0];
export const tabOf = view => PARENT[view] || view;
