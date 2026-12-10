import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { createWrappedTestData } from '@/data/wrappedTestData';
import type { WrappedVersion } from '@/types/wrapped';
import WrappedRenderer from './WrappedRenderer';

export default function WrappedTestPreview({ year, version, persona = null, profile = null, onClose }: {
    year: number;
    version: WrappedVersion;
    /** Profil de spectateur à montrer à la place de celui des données d'essai (`?persona=`). */
    persona?: string | null;
    /** Spectateur d'essai à montrer (`?profil=`, voir `WRAPPED_TEST_PROFILES`). */
    profile?: string | null;
    onClose: () => void;
}) {
    const { t, i18n } = useTranslation();
    const data = useMemo(() => createWrappedTestData(year, i18n.language, t, persona ?? undefined, profile), [year, i18n.language, t, persona, profile]);

    return <div className="contents" data-wrapped-test="true">
        <WrappedRenderer data={data} version={version} onClose={onClose} />
    </div>;
}
