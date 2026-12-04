import contextlib
import io
import tempfile
import unittest
from pathlib import Path

import generar_secretos_h as G


class GenerarSecretosH(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.ini = self.dir / "config.ini"
        self.ino = self.dir / "sketch"
        self.ino.mkdir()

    def test_escribe_la_clave_de_firma_sin_mostrarla(self):
        self.ini.write_text("[mqtt]\nprefijo = x\n\n[web]\nclave_firma = abc123def\n", encoding="utf-8")
        salida = io.StringIO()
        with contextlib.redirect_stdout(salida):
            nombres = G.generar(self.ini, self.ino)
        h = (self.ino / "secretos.h").read_text(encoding="utf-8")
        self.assertEqual(nombres, ["CLAVE_FIRMA"])
        self.assertIn('#define CLAVE_FIRMA "abc123def"', h)
        self.assertIn("#pragma once", h)
        self.assertNotIn("abc123def", salida.getvalue())

    def test_sin_clave_de_firma_avisa(self):
        self.ini.write_text("[mqtt]\nprefijo = x\n", encoding="utf-8")
        with self.assertRaises(SystemExit) as e:
            G.generar(self.ini, self.ino)
        self.assertIn("armar_dev_vars.py", str(e.exception))

    def test_rechaza_caracteres_raros(self):
        self.ini.write_text('[web]\nclave_firma = abc"; system("x\n', encoding="utf-8")
        with self.assertRaises(SystemExit):
            G.generar(self.ini, self.ino)


if __name__ == "__main__":
    unittest.main()
