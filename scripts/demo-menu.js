export const categories = [
  ['Soups',149,12,'Tomato Basil Soup|Sweet Corn Soup|Hot and Sour Soup|Manchow Soup|Mushroom Soup|Lemon Coriander Soup|Spinach Soup|Roasted Pumpkin Soup|Clear Vegetable Soup',['vegetable-stock','black-pepper','fresh-coriander']],
  ['Starters',229,16,'Crispy Corn|Honey Chilli Potato|Veg Spring Rolls|Dahi Ke Kebab|Hara Bhara Kebab|Cheese Balls|Aloo Chaat|Masala Papad|Chilli Mushroom',['vegetable-oil','cornflour','green-chilli']],
  ['Tandoori starters',279,22,'Paneer Tikka|Malai Chaap|Achari Paneer|Tandoori Mushroom|Hariyali Chaap|Tandoori Broccoli|Afghani Paneer|Tandoori Soya Tikka',['yogurt','garam-masala','lemon']],
  ['Chinese',259,18,'Veg Manchurian|Hakka Noodles|Chilli Paneer|Schezwan Noodles|Chilli Garlic Noodles|Veg Fried Rice|Chilli Garlic Rice|Kung Pao Vegetables|Crispy Lotus Stem',['soy-sauce','spring-onion','garlic']],
  ['North Indian mains',299,24,'Paneer Butter Masala|Kadai Paneer|Shahi Paneer|Palak Paneer|Malai Kofta|Chana Masala|Matar Paneer|Mushroom Masala|Dum Aloo',['tomato','onion','ginger']],
  ['Dal and rice',179,20,'Dal Makhani|Dal Tadka|Veg Biryani|Jeera Rice|Peas Pulao|Steamed Rice|Rajma Chawal|Chole Rice Bowl',['cumin','ghee','fresh-coriander']],
  ['Indian breads',69,10,'Butter Naan|Garlic Naan|Tandoori Roti|Lachha Paratha|Missi Roti|Plain Naan|Cheese Naan|Ajwain Paratha',['wheat-flour','butter','salt']],
  ['Pizza',299,23,'Margherita Pizza|Farmhouse Pizza|Tandoori Paneer Pizza|Mushroom Pizza|Garden Vegetable Pizza|Corn and Jalapeno Pizza|Four Cheese Pizza|Pesto Pizza',['pizza-dough','mozzarella','tomato']],
  ['Pasta',279,19,'Alfredo Pasta|Arrabbiata Pasta|Pesto Penne|Pink Sauce Pasta|Mushroom Fettuccine|Pasta Primavera|Spinach Ravioli|Baked Mac and Cheese',['pasta','olive-oil','garlic']],
  ['Burgers and sandwiches',189,17,'Aloo Tikki Burger|Grilled Paneer Burger|Mushroom Burger|Veg Club Sandwich|Bombay Sandwich|Corn and Cheese Sandwich|Pesto Vegetable Sandwich|Peri Peri Burger',['bread','lettuce','onion']],
  ['Beverages and mocktails',139,8,'Cold Coffee|Virgin Mojito|Blue Lagoon|Fresh Lime Soda|Mango Lassi|Masala Chaas|Iced Peach Tea|Watermelon Cooler|Rose Milk',['ice','drinking-water','sugar']],
  ['Desserts',159,10,'Chocolate Brownie|Gulab Jamun|Vanilla Ice Cream|Kesar Kulfi|Gajar Halwa|Rasmalai|Chocolate Mousse|Phirni',['sugar','milk','cream']]
]

export const ingredientNames = 'Paneer|Basmati rice|Cream|Vegetable stock|Black pepper|Fresh coriander|Vegetable oil|Cornflour|Green chilli|Yogurt|Garam masala|Lemon|Soy sauce|Spring onion|Garlic|Tomato|Onion|Ginger|Cumin|Ghee|Wheat flour|Butter|Salt|Pizza dough|Mozzarella|Pasta|Olive oil|Bread|Lettuce|Ice|Drinking water|Sugar|Milk|Mushroom|Broccoli|Potato|Sweet corn|Capsicum|Peas|Spinach|Soya chaap|Urad dal|Toor dal|Chickpeas|Kidney beans|Green beans|Pumpkin|Carrot|Cabbage|Cauliflower|Lotus stem|Cashew|Almond|Raisins|Pistachio|Saffron|Cardamom|Cinnamon|Clove|Bay leaf|Kasuri methi|Turmeric|Coriander powder|Red chilli powder|Chaat masala|Ajwain|Basil|Oregano|Parsley|Mint|Jalapeno|Paprika|Vinegar|Chilli sauce|Ketchup|Mustard|Mayonnaise|Processed cheese|Parmesan|Noodles|Semolina|Besan|Yeast|Baking powder|Breadcrumbs|Cocoa|Chocolate|Coffee|Mango pulp|Rose syrup|Blue curacao syrup|Peach syrup|Watermelon|Soda water|Ice cream|Khoya|Vanilla|Gram flour|Coconut milk|Dates'.split('|')
export const slug = text => text.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')
const special = {
  'paneer-tikka':['Charred paneer, peppers and onions with a mint and lemon finish.',{paneer:150,capsicum:35},279],
  'paneer-butter-masala':['Paneer simmered in a smooth tomato, butter and cashew gravy.',{paneer:150,cream:30,cashew:12,butter:12},329],
  'dal-makhani':['Slow-cooked black lentils finished with butter and cream.',{'urad-dal':80,cream:25,butter:10},259],
  'jeera-rice':['Basmati rice tossed with toasted cumin and ghee.',{'basmati-rice':110},149],
  'virgin-mojito':['Mint, lime and soda served over ice.',{mint:12,lemon:30,'soda-water':180},169],
  'chocolate-brownie':['A warm chocolate brownie with a soft centre.',{chocolate:45,cocoa:12,'wheat-flour':50,butter:20},189]
}
const mains = [
  ['tomato','sweet-corn','cabbage','carrot','mushroom','lemon','spinach','pumpkin','green-beans'],
  ['sweet-corn','potato','cabbage','yogurt','spinach','processed-cheese','potato','besan','mushroom'],
  ['paneer','soya-chaap','paneer','mushroom','soya-chaap','broccoli','paneer','soya-chaap'],
  ['cabbage','noodles','paneer','noodles','noodles','basmati-rice','basmati-rice','capsicum','lotus-stem'],
  ['paneer','paneer','paneer','spinach','potato','chickpeas','peas','mushroom','potato'],
  ['urad-dal','toor-dal','basmati-rice','basmati-rice','peas','basmati-rice','kidney-beans','chickpeas'],
  ['butter','garlic','wheat-flour','wheat-flour','besan','wheat-flour','mozzarella','ajwain'],
  ['basil','capsicum','paneer','mushroom','broccoli','sweet-corn','parmesan','basil'],
  ['cream','tomato','basil','cream','mushroom','broccoli','spinach','mozzarella'],
  ['potato','paneer','mushroom','capsicum','potato','sweet-corn','basil','paprika'],
  ['coffee','mint','blue-curacao-syrup','lemon','mango-pulp','yogurt','peach-syrup','watermelon','rose-syrup'],
  ['chocolate','khoya','ice-cream','saffron','carrot','paneer','chocolate','basmati-rice']
]
export function demoMenu() {
  return categories.flatMap(([category,base,minutes,names,basics],group) => names.split('|').map((name,index) => {
    const id = slug(name)
    const main = mains[group][index]
    const recipe = Object.fromEntries(basics.map((sku,i) => [sku,[30,8,12][i]]))
    recipe[main] = 45
    const [description,extra,price] = special[id] ?? [
      `${name} prepared to order with ${main.replaceAll('-',' ')} and ${basics[1].replaceAll('-',' ')}.`,
      {},base + (index % 4) * 20
    ]
    Object.assign(recipe,extra)
    return { id, name, description, category, recipe, price:price * 100, available:true, prepMinutes:minutes + index % 4,
      dietary:'vegetarian', popular:index === 0 || index === 3 }
  }))
}
