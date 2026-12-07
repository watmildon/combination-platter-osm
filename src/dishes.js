// The dishes on the conveyor belt: each Pinhead icon and the OSM tag it
// stands for. Clicking a dish looks that tag up. Run `npm run check-specials`
// after editing to make sure every tag still finds objects.
export const DISHES = [
  { icon: 'burger', name: 'Burger', q: 'cuisine=burger' },
  { icon: 'pizza', name: 'Pizza', q: 'cuisine=pizza' },
  { icon: 'taco', name: 'Taco', q: 'cuisine=mexican' },
  { icon: 'sushi', name: 'Sushi', q: 'cuisine=sushi' },
  { icon: 'noodles', name: 'Noodles', q: 'cuisine=noodle' },
  { icon: 'hot-dog', name: 'Hot dog', q: 'cuisine=hot_dog' },
  { icon: 'cheese', name: 'Cheese', q: 'shop=cheese' },
  { icon: 'pretzel', name: 'Pretzel', q: 'cuisine=pretzel' },
  { icon: 'sandwich', name: 'Sub sandwich', q: 'cuisine=sandwich' },
  { icon: 'bread', name: 'Bread', q: 'shop=bakery' },
  { icon: 'egg', name: 'Egg', q: 'cuisine=breakfast' },
  { icon: 'apple', name: 'Apple', q: 'shop=greengrocer' },
  { icon: 'spice', name: 'Spice', q: 'shop=spices' },
  { icon: 'donut', name: 'Donut', q: 'cuisine=donut' },
  { icon: 'cupcake', name: 'Cupcake', q: 'shop=pastry' },
  { icon: 'coffee', name: 'Coffee', q: 'amenity=cafe' },
];
