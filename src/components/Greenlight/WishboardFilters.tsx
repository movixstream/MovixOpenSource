import React from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'framer-motion';
import { Search, Film, Tv, Filter, TrendingUp, Clock } from 'lucide-react';
import { Select } from '../ui/select';
import { Input } from '../ui/input';
import { Button } from '../ui/button';

interface WishboardFiltersProps {
    searchQuery: string;
    onSearchChange: (value: string) => void;
    mediaType: 'all' | 'movie' | 'tv';
    onMediaTypeChange: (value: 'all' | 'movie' | 'tv') => void;
    status: string;
    onStatusChange: (value: string) => void;
    sortBy: string;
    onSortChange: (value: string) => void;
}

const typeOptions = [
    { value: 'all', label: 'greenlight.allFilter', icon: null },
    { value: 'movie', label: 'admin.movies', icon: Film },
    { value: 'tv', label: 'admin.tvShows', icon: Tv },
] as const;

const statusOptions = [
    { value: 'all', label: 'greenlight.allStatuses' },
    { value: 'pending', label: 'greenlight.underReview' },
    { value: 'searching', label: 'greenlight.scouting2' },
    { value: 'added', label: 'greenlight.greenlighted' },
    { value: 'rejected', label: 'greenlight.rejectedStatus' },
    { value: 'not_found', label: 'greenlight.notFoundStatus' },
    { value: 'not_found_recent', label: 'greenlight.tooRecent' },
];

const sortOptions = [
    { value: 'votes_desc', label: 'greenlight.mostRequested', icon: TrendingUp },
    { value: 'votes_asc', label: 'greenlight.leastRequested', icon: TrendingUp },
    { value: 'date_desc', label: 'greenlight.mostRecent', icon: Clock },
    { value: 'date_asc', label: 'greenlight.oldest', icon: Clock },
];

export const WishboardFilters: React.FC<WishboardFiltersProps> = ({
    searchQuery,
    onSearchChange,
    mediaType,
    onMediaTypeChange,
    status,
    onStatusChange,
    sortBy,
    onSortChange,
}) => {
    const { t } = useTranslation();
    return (
        <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-4 mb-6"
        >
            {/* Header */}
            <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-lg font-semibold text-white">
                    <Filter className="h-5 w-5 text-red-500" />
                    {t('greenlight.search')}
                </h3>
            </div>

            {/* Search input */}
            <div className="relative">
                <Input
                    type="text"
                    placeholder={t('greenlight.searchProject')}
                    value={searchQuery}
                    onChange={(e) => onSearchChange(e.target.value)}
                    className="pl-10 pr-10"
                />
                <Search className="absolute left-3 top-1/2 h-4 w-4 z-20 -translate-y-1/2 text-white opacity-40 pointer-events-none" />
                {searchQuery && (
                    <motion.button
                        initial={{ opacity: 0, scale: 0.8 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.8 }}
                        onClick={() => onSearchChange('')}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white transition-colors"
                    >
                        ×
                    </motion.button>
                )}
            </div>

            {/* Filter buttons and dropdowns */}
            <div className="flex flex-wrap items-center gap-2">
                {/* Type filters */}
                <div className="flex items-center gap-2">
                    {typeOptions.map(({ value, label, icon: Icon }) => (
                        <Button
                            key={value}
                            size="sm"
                            variant={mediaType === value ? 'default' : 'secondary'}
                            aria-pressed={mediaType === value}
                            className="gap-1.5 text-sm"
                            onClick={() => onMediaTypeChange(value)}
                        >
                            {Icon && <Icon className="h-4 w-4" aria-hidden="true" />}
                            {t(label)}
                        </Button>
                    ))}
                </div>

                {/* Divider */}
                <div className="h-6 w-px bg-white/10" />

                {/* Status dropdown */}
                <Select
                  value={status}
                  onChange={onStatusChange}
                  className="w-auto min-w-[160px]"
                  placeholder={t('greenlight.allStatuses')}
                  options={statusOptions.map((option) => ({ value: option.value, label: t(option.label) }))}
                />

                {/* Sort dropdown */}
                <Select
                  value={sortBy}
                  onChange={onSortChange}
                  className="min-w-[160px]"
                  placeholder={t('greenlight.sortBy')}
                  options={sortOptions.map((option) => ({
                    value: option.value,
                    label: t(option.label),
                    icon: <option.icon className="h-4 w-4 flex-none opacity-80" />,
                  }))}
                />
            </div>
        </motion.div>
    );
};

export default WishboardFilters;