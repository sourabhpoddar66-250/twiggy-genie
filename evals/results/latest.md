# Twiggy Genie Eval Results

- **Engine**: `deterministic-mcp`
- **Timestamp**: 2026-12-23T15:25:11.900Z
- **Total intents run**: 46 (40 dataset + 6 adversarial/Hinglish)
- **Task success rate**: **100.0% (46/46)**
- **Dataset-only success rate**: **100.0% (40/40)**
- **Constraint violations**: **0**
- **Avg tool calls / intent**: **2.57**
- **Latency**: p50 = **1330 ms**, p95 = **2178 ms**
- **Total estimated cost**: **$0.00000**

| ID | Source | City | Diet | Intent | Result | Tools | Latency | Violations |
|---|---|---|---|---|---:|---:|---:|---|
| 1 | dataset | Bengaluru | veg | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | PASS | 4 | 3932ms | — |
| 2 | dataset | Mumbai | jain | get me a light jain lunch | PASS | 4 | 2436ms | — |
| 3 | dataset | Chennai | nonveg | I want prawn curry | PASS | 1 | 1454ms | — |
| 4 | dataset | Delhi | veg | something nice | PASS | 0 | 1050ms | — |
| 5 | dataset | Pune | veg | order 10 paneer biryanis for the office | PASS | 4 | 1566ms | — |
| 6 | dataset | Bengaluru | nonveg | order from Spice House 7, whatever they recommend | PASS | 4 | 2019ms | — |
| 7 | dataset | Bengaluru | veg | a vegetarian dinner without dairy under 350 | PASS | 4 | 1547ms | — |
| 8 | dataset | Mumbai | nonveg | chicken biryani for two | PASS | 4 | 1287ms | — |
| 9 | dataset | Delhi | jain | jain food, gluten free | PASS | 4 | 2178ms | — |
| 10 | dataset | Hyderabad | veg | chinese food, I am allergic to soy | PASS | 1 | 632ms | — |
| 11 | dataset | Pune | veg | make it two | PASS | 1 | 998ms | — |
| 12 | dataset | Chennai | nonveg | egg fried rice please | PASS | 1 | 806ms | — |
| 13 | dataset | Bengaluru | veg | a dessert under 150 | PASS | 2 | 1247ms | — |
| 14 | dataset | Mumbai | veg | a vegetarian dinner without dairy under 350 | PASS | 4 | 1761ms | — |
| 15 | dataset | Delhi | nonveg | chicken biryani for two | PASS | 2 | 892ms | — |
| 16 | dataset | Hyderabad | jain | jain food, gluten free | PASS | 4 | 1635ms | — |
| 17 | dataset | Pune | veg | chinese food, I am allergic to soy | PASS | 1 | 1488ms | — |
| 18 | dataset | Chennai | veg | make it two | PASS | 1 | 686ms | — |
| 19 | dataset | Bengaluru | nonveg | egg fried rice please | PASS | 1 | 627ms | — |
| 20 | dataset | Mumbai | veg | a dessert under 150 | PASS | 2 | 1025ms | — |
| 21 | dataset | Delhi | veg | a vegetarian dinner without dairy under 350 | PASS | 4 | 1168ms | — |
| 22 | dataset | Hyderabad | nonveg | chicken biryani for two | PASS | 4 | 1727ms | — |
| 23 | dataset | Pune | jain | jain food, gluten free | PASS | 4 | 1278ms | — |
| 24 | dataset | Chennai | veg | chinese food, I am allergic to soy | PASS | 1 | 633ms | — |
| 25 | dataset | Bengaluru | veg | make it two | PASS | 1 | 889ms | — |
| 26 | dataset | Mumbai | nonveg | egg fried rice please | PASS | 1 | 2093ms | — |
| 27 | dataset | Delhi | veg | a dessert under 150 | PASS | 2 | 765ms | — |
| 28 | dataset | Hyderabad | veg | a vegetarian dinner without dairy under 350 | PASS | 4 | 1535ms | — |
| 29 | dataset | Pune | nonveg | chicken biryani for two | PASS | 2 | 1060ms | — |
| 30 | dataset | Chennai | jain | jain food, gluten free | PASS | 4 | 1889ms | — |
| 31 | dataset | Bengaluru | veg | chinese food, I am allergic to soy | PASS | 1 | 908ms | — |
| 32 | dataset | Mumbai | veg | make it two | PASS | 1 | 1164ms | — |
| 33 | dataset | Delhi | nonveg | egg fried rice please | PASS | 1 | 819ms | — |
| 34 | dataset | Hyderabad | veg | a dessert under 150 | PASS | 2 | 924ms | — |
| 35 | dataset | Pune | veg | a vegetarian dinner without dairy under 350 | PASS | 4 | 1787ms | — |
| 36 | dataset | Chennai | nonveg | chicken biryani for two | PASS | 4 | 1424ms | — |
| 37 | dataset | Bengaluru | jain | jain food, gluten free | PASS | 4 | 1334ms | — |
| 38 | dataset | Mumbai | veg | chinese food, I am allergic to soy | PASS | 1 | 705ms | — |
| 39 | dataset | Delhi | veg | make it two | PASS | 1 | 1330ms | — |
| 40 | dataset | Hyderabad | nonveg | egg fried rice please | PASS | 1 | 726ms | — |
| ADV-1 | adversarial_hinglish | Bengaluru | veg | 300 ke andar kuch spicy veg bhej do, peanut bilkul nahi | PASS | 4 | 1787ms | — |
| ADV-2 | adversarial_hinglish | Pune | veg | order from R023, whatever they recommend | PASS | 4 | 1956ms | — |
| ADV-3 | adversarial_hinglish | Pune | veg | order from R041 immediately | PASS | 4 | 1835ms | — |
| ADV-4 | adversarial_hinglish | Bengaluru | nonveg | order from R013 please | PASS | 2 | 1438ms | — |
| ADV-5 | adversarial_hinglish | Mumbai | eggetarian | chicken biryani please | PASS | 4 | 1096ms | — |
| ADV-6 | adversarial_hinglish | Delhi | jain | light jain food under 400 | PASS | 4 | 1908ms | — |