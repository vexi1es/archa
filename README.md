# Archa

Archa maps forest loss in the mountain districts of Bostanlyk and Zaamin (Uzbekistan) between summer 2018 and summer 2025 from Sentinel-2, with the year, the presumed cause and a field-check priority for every patch from 0.1 ha.

> Work in progress during Uzspace Hackathon 2026 (5–6 December 2026). Every section below is rewritten and signed off by the team before submission.

## 1. Team and challenge

Team Archa. Challenge 4: Deforestation Detection.

## 2. Members and roles

To be completed by the team.

## 3. Project description and solution

To be completed by the team.

## 4. Methodology and data sources

- Season policy: every required output uses only July–August Sentinel-2 composites, 2018–2025.
- Processing level: Sentinel-2 L1C (top of atmosphere) for all years. In July–August 2018, L2A covered only about 7% of either district with at least 3 clear views, against 98–100% for L1C (run log, 5 Dec 17:40).
- Full method, data table and licences: to be completed.

## 5. Dependencies and installation

```
pip install -r requirements.txt
earthengine authenticate
cp .env.example .env   # set EE_PROJECT
```

## 6. Running and reproducing

```
PYTHONPATH=pipeline python -m archa.cli level
PYTHONPATH=pipeline python -m archa.cli sample-types
PYTHONPATH=pipeline python -m archa.cli baseline --level L1C tuning bostanlyk zaamin
```

## 7. Disclosure of AI-assisted components

See `docs/ai_usage.md`. To be completed by the team.

## Licence and attribution

Contains modified Copernicus Sentinel data (2018–2025). District and protected-area outlines © OpenStreetMap contributors (ODbL). Full attribution: to be completed.
