-- Constancia emitida: inmutable (sin UPDATE ni DELETE).
CREATE OR REPLACE FUNCTION constancia_inmutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Constancia: los registros emitidos son inmutables (%)', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER constancia_proteccion
  BEFORE UPDATE OR DELETE ON "Constancia"
  FOR EACH ROW EXECUTE FUNCTION constancia_inmutable();
