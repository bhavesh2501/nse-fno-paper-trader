# Interactive Live 15-Min NSE Paper Trading Loop (Run during market hours 09:15-15:25 IST)
# Press Ctrl+C anytime to stop.
$NodeExe = 'C:\Program Files\nodejs\node.exe'
$TraderJs = 'C:\Users\bhave\.gemini\antigravity\scratch\fno-crypto-paper-trader\repos\nse-fno-paper-trader\trader.mjs'

Write-Host "Starting Indian NSE F&O 15-Min Live Paper Trader (PAPER TRADING ONLY)..." -ForegroundColor Cyan
Write-Host "Watchlist: NIFTY, BANKNIFTY, ICICIBANK, RELIANCE, LT, SBIN | Press Ctrl+C to stop.`n"

while ($true) {
  & $NodeExe $TraderJs --run
  Write-Host "`nWaiting 5 minutes for next mark-to-market / 15-min bar check...`n" -ForegroundColor DarkGray
  Start-Sleep -Seconds 300
}
