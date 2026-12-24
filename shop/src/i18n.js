/* Языки витрины. Русский полный. Казахский и английский переведены для основных элементов и по умолчанию выключены:
   перед включением (Настройки → Языки) переводы должен вычитать носитель языка. Чего нет в словаре, показывается по-русски. */
const D = {
  shelves: ['Шкафы', 'Шкафтар', 'Bookcases'], catalog: ['Каталог', 'Каталог', 'Catalogue'], collections: ['Подборки', 'Топтамалар', 'Selections'], about: ['О магазине', 'Дүкен туралы', 'About'],
  search: ['Поиск', 'Іздеу', 'Search'], search_ph: ['Название, автор или ISBN', 'Атауы, авторы немесе ISBN', 'Title, author or ISBN'], cart: ['Корзина', 'Себет', 'Basket'], fav: ['Избранное', 'Таңдаулылар', 'Saved'], orders: ['Мои заказы', 'Тапсырыстарым', 'My orders'],
  add: ['В корзину', 'Себетке', 'Add to basket'], in_cart: ['Уже в корзине', 'Себетте', 'In your basket'], fav_add: ['В избранное', 'Таңдаулыға қосу', 'Save'], fav_del: ['Убрать из избранного', 'Таңдаулыдан алу', 'Remove from saved'],
  ask_price: ['Цена по запросу', 'Бағасын сұраңыз', 'Price on request'], sold: ['Продана', 'Сатылды', 'Sold'], one: ['Один экземпляр', 'Бір дана', 'One copy'],
  author: ['Автор', 'Авторы', 'Author'], publisher: ['Издательство', 'Баспа', 'Publisher'], year: ['Год издания', 'Шыққан жылы', 'Year'], pages: ['Страниц', 'Бет саны', 'Pages'], size: ['Размер', 'Өлшемі', 'Size'], binding: ['Переплёт', 'Мұқабасы', 'Binding'], lang: ['Язык', 'Тілі', 'Language'], cond: ['Состояние', 'Күйі', 'Condition'], sku: ['Номер в каталоге', 'Каталог нөмірі', 'Catalogue no.'], price: ['Цена', 'Бағасы', 'Price'], genre: ['Раздел', 'Бөлім', 'Section'],
  sort: ['Сначала', 'Алдымен', 'Sort'], show: ['Показать', 'Көрсету', 'Show'], reset: ['Сбросить всё', 'Тазалау', 'Clear all'], filters: ['Отбор книг', 'Кітаптарды іріктеу', 'Filters'], newest: ['Новые поступления', 'Жаңа түскендер', 'New arrivals'], related: ['Похожие книги', 'Ұқсас кітаптар', 'Similar books'],
  checkout: ['Оформить заказ', 'Тапсырыс беру', 'Checkout'], delivery: ['Доставка и оплата', 'Жеткізу және төлем', 'Delivery and payment'], home: ['Главная', 'Басты бет', 'Home'], descr: ['О книге', 'Кітап туралы', 'About the book']
};
export const LOCALES = ['ru', 'kk', 'en'];
export const t = (lang, key) => { const r = D[key]; if (!r) throw new Error('i18n: ' + key); return r[LOCALES.indexOf(lang)] || r[0]; };
