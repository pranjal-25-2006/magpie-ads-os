import { addDays } from '../core/dates.ts'
import { reelKey, type ReelInput } from '../core/reels.ts'

// Invented, like everything else in the demo: accounts, captions, words and counts.
type Row = [brand: string, daysAgo: number, views: number, likes: number, comments: number, caption: string, transcript: string]
const ROWS: Row[] = [
  ['Warmloop', 2, 48200, 2310, 96, 'POV: it is 1:05 and the pantry line has not moved', 'Tired of this? Nine people, one microwave. I ate at my desk ten minutes ago. Plug it in at half past twelve and you are done.'],
  ['Warmloop', 9, 391000, 27400, 1240, 'We counted every minute in the microwave queue for a month', 'We timed the microwave queue for a month. Eleven minutes a day. That is four hours of lunch gone, standing next to a machine that beeps.'],
  ['Warmloop', 17, 36500, 1490, 61, 'What is in the box today', 'Watch how it works. Rajma on the bottom, rice on top, plug it in at your desk. See you at one.'],
  ['Warmloop', 26, 52800, 2650, 118, 'Delivery bill, but make it honest', 'What did you spend on ordering in last month? Open the app. Go on. I will wait.'],
  ['Warmloop', 38, 29900, 1120, 43, 'New colours are here', 'Three new colours, same box. Which one is going on your desk?'],
  ['Warmloop', 51, 44100, 1980, 77, 'Desk lunch, no line', 'No more pantry line. This is week three and I have not missed it once.'],
  ['Steelpod', 4, 18700, 610, 28, 'Steel vs plastic after one curry', 'Steel vs plastic. Same curry, same night. One rinsed clean. The other is orange now, forever.'],
  ['Steelpod', 13, 22400, 840, 35, 'Drop test, third floor', 'See what happens when we drop it from the third floor. Lid stays shut. No leak. The dal is fine.'],
  ['Steelpod', 22, 143000, 9800, 612, 'Our lid survived a delivery bike', 'We strapped it to a delivery bike for a week. Potholes, rain, one small crash. Not one drop. That is why we built a steel lid.'],
  ['Steelpod', 35, 16900, 520, 19, 'Warranty, explained in 20 seconds', 'Here is what the warranty covers. Lid, heating plate, cable. You send it, we fix it.'],
  ['Steelpod', 48, 20300, 700, 31, 'What is your lunchbox made of?', 'Did you know most lunchboxes stain in a week? Turn yours over and read the number.'],
  ['Tiffora', 3, 88400, 7900, 402, 'Mom packed two. One was for my manager.', 'My mother does not trust the canteen. So she packed one for me and one for my manager. He asked for the recipe.'],
  ['Tiffora', 11, 71200, 5600, 288, 'The first box we ever made', 'We started this at our kitchen table. This is box number one. It does not close properly and I love it.'],
  ['Tiffora', 19, 63900, 4700, 197, 'Dal, two cities away', 'She makes it in Pune, I eat it in Mumbai. Home food should not arrive cold.'],
  ['Tiffora', 30, 512000, 46100, 3870, 'I called my mom from the office pantry', 'I called my mom from the office and said the dal tastes like home. She said, of course it does, I made it. Then neither of us talked for a bit.'],
  ['Tiffora', 44, 58800, 3900, 160, 'Sunday batch cooking with family', 'Here is how my family packs five lunches on a Sunday. Everyone has a job. Mine is lids.'],
  ['Lunchcraft', 5, 31200, 1340, 58, 'High protein lunch in three steps', 'Here is how to pack thirty grams of protein in three steps. Paneer, dal, curd. Done.'],
  ['Lunchcraft', 14, 27800, 1010, 44, 'My 4 pm before and after', 'After 21 days of fresh lunch, no more 4 pm slump. Same job, same meetings, more energy.'],
  ['Lunchcraft', 24, 35600, 1720, 83, 'Is takeaway really that oily?', 'Is your takeaway that oily? I put a napkin on it. Look. Now look at mine.'],
  ['Lunchcraft', 33, 24900, 880, 30, 'Meal plan drop', 'Five fresh lunches, one list. Save this and stop thinking about it.'],
  ['Lunchcraft', 49, 29100, 1190, 52, 'What a balanced box looks like', 'Half vegetables, a quarter protein, a quarter grain. That is the whole diet plan.'],
  ['Heatly', 6, 12400, 390, 22, 'Hot lunch at 80 km/h', 'Plug it in the truck socket at the dhaba, eat hot at the next stop. That is it.'],
  ['Heatly', 15, 97600, 6900, 540, 'A truck driver reviews our lunchbox', 'He has been on the road for 22 years. Cold roti, every day. This was his first hot lunch in the cab. Watch his face.'],
  ['Heatly', 27, 14800, 470, 26, 'Site crew, day one', 'Forty people on this site, no kitchen. We brought ten boxes and one long cable.'],
  ['Heatly', 41, 11300, 330, 14, 'Car kit unboxing', 'Here is what is in the car kit. Box, cable, socket adapter. Works anywhere you can park.'],
  ['Heatly', 55, 13600, 420, 18, 'Train test, 14 hours', 'Fourteen hours on a train, two hot meals, one socket I had to share.'],
]

export const demoHandle = (brand: string) => `${brand.toLowerCase()}.demo`
export const demoReels = (brand: string, today: string): ReelInput[] =>
  ROWS.filter((r) => r[0] === brand).map(([, ago, views, likes, comments, caption, transcript]) => {
    const reel = { permalink: null, postedOn: addDays(today, -ago), views, likes, comments, caption, transcript }
    return { ...reel, externalId: reelKey(reel) }
  })
