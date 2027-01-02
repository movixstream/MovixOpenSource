import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Key, ArrowRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import ReusableModal from '@/components/ui/reusable-modal';

interface JoinPartyModalProps {
    isOpen: boolean;
    onClose: () => void;
}

const JoinPartyModal: React.FC<JoinPartyModalProps> = ({ isOpen, onClose }) => {
    const [code, setCode] = useState('');
    const navigate = useNavigate();
    const { t } = useTranslation();

    const handleClose = () => {
        onClose();
        setCode('');
    };

    const handleJoin = (e: React.FormEvent) => {
        e.preventDefault();
        if (code.trim().length >= 3) {
            handleClose();
            navigate(`/watchparty/join/${code.toUpperCase()}`);
        }
    };

    return (
        <ReusableModal
            isOpen={isOpen}
            onClose={handleClose}
            title={<><Key className="text-red-500 h-5 w-5" aria-hidden="true" />{t('watchParty.joinParty')}</>}
            className="max-w-md"
        >
            <form onSubmit={handleJoin} className="space-y-6">
                <div className="space-y-2">
                    <label htmlFor="code" className="text-sm font-medium text-white/70">
                        {t('watchParty.roomCode')}
                    </label>
                    <div className="relative">
                        <Input
                            id="code"
                            value={code}
                            onChange={(e) => setCode(e.target.value.toUpperCase())}
                            placeholder={t('watchParty.codeExample')}
                            className="bg-black/50 border-white/10 text-white placeholder:text-white/30 text-center text-2xl tracking-[0.15em] font-mono h-16 uppercase focus-visible:ring-white"
                            maxLength={8}
                            autoFocus
                        />
                        <div className="absolute inset-x-0 bottom-0 h-0.5 bg-gradient-to-r from-transparent via-red-500/50 to-transparent" />
                    </div>
                    <p className="text-xs text-white/40 text-center">
                        {t('watchParty.enterHostCode')}
                    </p>
                </div>

                <motion.div
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                >
                    <Button
                        type="submit"
                        disabled={code.length < 3}
                        className="w-full h-12 bg-red-600 hover:bg-red-700 text-white font-medium text-lg"
                    >
                        {t('watchParty.join')}
                        <ArrowRight className="ml-2 h-5 w-5" />
                    </Button>
                </motion.div>
            </form>
        </ReusableModal>
    );
};

export default JoinPartyModal;
