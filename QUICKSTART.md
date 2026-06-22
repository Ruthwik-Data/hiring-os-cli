# Quick Start Guide

Get the Hiring OS CLI running in 5 minutes.

## 1. Clone & Install

```bash
git clone https://github.com/YOUR_USERNAME/hiring-os-cli.git
cd hiring-os-cli
npm install
npm run build
```

## 2. Configure

```bash
# Copy example config
cp .env.example .env

# Add your Adzuna API credentials
# Get free credentials at: https://www.adzuna.com/api
```

Edit `.env`:
```env
ADZUNA_APP_ID=your_id
ADZUNA_API_KEY=your_key
```

## 3. Run

```bash
# Start backend server
npm start &

# Use CLI (in another terminal)
npm run hiring-os jobs discover
```

## 4. Start Automation

```bash
npm run hiring-os autopilot start
```

The system will now:
- ✅ Discover 250+ real jobs hourly
- ✅ Auto-apply to qualified roles (5/day max)
- ✅ Track all applications
- ✅ Generate reports

## Common Commands

```bash
# Discover jobs
npm run hiring-os jobs discover

# View all jobs
npm run hiring-os jobs list

# Apply manually
node apply_manual.js <jobId> --force

# View applications
npm run hiring-os applications list

# Check automation
npm run hiring-os agents status

# Get analytics
npm run hiring-os report summary
```

## Get Free Adzuna API Key

1. Visit https://www.adzuna.com/api/
2. Sign up for free
3. Copy your App ID and API Key
4. Add to `.env`

Takes 2 minutes.

## Troubleshooting

**No jobs found?**
```bash
npm run hiring-os config status
npm run hiring-os jobs discover
```

**Backend won't start?**
```bash
npm run build
npm start
```

**Applications not tracking?**
```bash
npm run hiring-os applications list
```

## Next Steps

- Read full [README.md](README.md) for all 58 commands
- Check [safety features](README.md#safety-features)
- Review [quality gates](README.md#quality-gates)
- Explore [automation schedule](README.md#automation-schedule)

## Support

- Issues? Create a GitHub issue
- Questions? Check the [README](README.md)
- Docs? See [Architecture](README.md#architecture)

---

**Status**: Production Ready ✅  
**Time to Setup**: ~5 minutes  
**Free API**: Yes (Adzuna offers free tier)
