import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

const FIRST_YEAR = 2024;

/** Une puce par année, la plus récente d'abord, comme sur les télés. */
export default function WrappedYears({ year }: { year: number }) {
    const { t } = useTranslation();
    const last = new Date().getFullYear();
    return (
        <nav aria-label={t('wrappedStory.years')} className="flex flex-wrap gap-2">
            {Array.from({ length: last - FIRST_YEAR + 1 }, (_, n) => last - n).map(value => (
                <Link key={value} to={`/wrapped/${value}`} aria-current={value === year ? 'page' : undefined} className={`flex min-h-11 items-center rounded-full px-5 text-sm font-bold ${value === year ? 'bg-[#a9dfff] text-[#101318]' : 'bg-white/10 hover:bg-white/20'}`}>{value}</Link>
            ))}
        </nav>
    );
}
