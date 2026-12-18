# PCB del sistema (KiCad 10)

Placa propia de 86,5 × 134,5 mm en FR4, con pistas por las dos caras, fabricada por planchado.

| Archivo | Qué es |
|---|---|
| `Diagrama_PCB.kicad_sch` | Esquemático (33 componentes) |
| `Diagrama_PCB.kicad_pcb` | Diseño de la placa (ruteo y huellas) |
| `Diagrama_PCB.kicad_pro` / `.kicad_prl` | Proyecto de KiCad (abrir este para ver todo) |
| `Lista_de_componentes.csv` | Lista de componentes sacada de la placa (separador `;`) |
| `DRC.rpt` | Reporte de la revisión de reglas de diseño (84 avisos, explicados en el informe, Figura 10) |
| `version_anterior/` | Exportaciones de la versión con LM2596 (solo registro) |

Bloques principales:

- **U1** ESP32-S3-WROOM-1 N16R8.
- **U2** LD1117S33: 5 V del USB-C → 3,3 V para el ESP32 y el sensor.
- **U3** L7805 con disipador: 12 V → 5 V, solo para el humidificador.
- **Q1 / Q2** AOD4184A low-side: ventiladores (gate IO5) y humidificador (gate IO4), con 100 Ω de gate y 100 kΩ a tierra.
- **3 × 1N5825**: protección de polaridad en la entrada de 12 V y rueda libre de los ventiladores.
- Sensor SHT30 por bornera de 4 pines (SDA IO38, SCL IO39, 3,3 V). Botones Reset y Boot.

Para abrirlo: KiCad 10 → *Archivo → Abrir proyecto* → `Diagrama_PCB.kicad_pro`.
