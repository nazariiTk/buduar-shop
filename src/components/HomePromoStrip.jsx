import { Link } from 'react-router-dom';
import { ArrowRight, Sparkles } from 'lucide-react';
import BoudoirOrnament from './BoudoirOrnament';

const PROMO_CARDS = [
  {
    key: 'women',
    eyebrow: 'Для неї',
    title: 'Жіноча колекція',
    description: 'Вишукана білизна, купальники та пляжні образи',
    cta: 'До колекції',
    to: '/catalog/women',
  },
  {
    key: 'men',
    eyebrow: 'Для нього',
    title: 'Чоловіча колекція',
    description: 'Італійська бавовна: базова білизна, майки та футболки',
    cta: 'До колекції',
    to: '/catalog/men',
  },
  {
    key: 'club',
    eyebrow: 'Дисконтна картка',
    title: 'Клуб привілеїв',
    description: 'Підключіть картку бутиків «Будуар» у Telegram для знижки та історії покупок',
    cta: 'Особистий кабінет',
    to: '/account',
    icon: Sparkles,
  },
];

export default function HomePromoStrip() {
  return (
    <section className="px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto pb-4 md:pb-6">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 md:gap-6">
        {PROMO_CARDS.map((card) => {
          const Icon = card.icon;
          return (
            <Link
              key={card.key}
              to={card.to}
              className="group bg-surface border border-border/40 hover:border-primary/70 transition-colors duration-300 p-6 sm:p-7 relative flex flex-col justify-between focus-visible:outline-primary"
            >
              <BoudoirOrnament
                variant="corner"
                className="w-6 h-6 text-border/55 absolute top-2 right-2 -scale-x-100 pointer-events-none"
              />
              <div>
                <p className="text-xs uppercase tracking-[0.25em] text-text-light font-serif mb-2 inline-flex items-center gap-1.5">
                  {Icon && <Icon className="w-3.5 h-3.5 text-primary" />}
                  {card.eyebrow}
                </p>
                <h2 className="text-2xl font-serif text-text group-hover:text-primary transition-colors duration-300 mb-2">
                  {card.title}
                </h2>
                <p className="text-sm text-text-light leading-relaxed mb-5">
                  {card.description}
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs font-serif uppercase tracking-widest text-primary">
                {card.cta}
                <ArrowRight className="w-3.5 h-3.5 transition-transform duration-300 group-hover:translate-x-1" />
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
