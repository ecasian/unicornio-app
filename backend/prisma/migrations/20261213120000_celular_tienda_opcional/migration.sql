-- El celular de una tienda externa es opcional; los existentes se conservan.
ALTER TABLE "Cliente" ALTER COLUMN "celular" DROP NOT NULL;
