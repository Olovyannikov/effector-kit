export interface Dish {
  id: string;
  name: string;
  description: string;
  price: number;
}

export interface Restaurant {
  id: string;
  name: string;
  cuisine: string;
  dishes: Dish[];
}

export const restaurants: Restaurant[] = [
  {
    id: 'napoli',
    name: 'Napoli',
    cuisine: 'Pizza',
    dishes: [
      {
        id: 'margherita',
        name: 'Margherita',
        description: 'Tomatoes, mozzarella, basil',
        price: 9,
      },
      {
        id: 'diavola',
        name: 'Diavola',
        description: 'Spicy salami, chili, mozzarella',
        price: 12,
      },
      {
        id: 'tiramisu',
        name: 'Tiramisu',
        description: 'Mascarpone, espresso, cocoa',
        price: 6,
      },
    ],
  },
  {
    id: 'umami',
    name: 'Umami',
    cuisine: 'Ramen',
    dishes: [
      {
        id: 'tonkotsu',
        name: 'Tonkotsu',
        description: 'Pork broth, chashu, egg',
        price: 14,
      },
      {
        id: 'gyoza',
        name: 'Gyoza',
        description: 'Six pan-fried dumplings',
        price: 7,
      },
    ],
  },
];

export function findRestaurant(id: string): Restaurant | undefined {
  return restaurants.find(restaurant => restaurant.id === id);
}
