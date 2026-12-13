import os, smtplib, ssl, sys
from email.message import EmailMessage
from dotenv import load_dotenv

load_dotenv()

host = os.getenv("SMTP_HOST", "smtp.gmail.com")
port = int(os.getenv("SMTP_PORT", "587"))
user = os.getenv("SMTP_USER")
pw = os.getenv("SMTP_PASS")
sender = os.getenv("MAIL_FROM", user)
to = sys.argv[1] if len(sys.argv) > 1 else user

msg = EmailMessage()
msg["Subject"] = "QueueSmart SMTP test"
msg["From"] = sender
msg["To"] = to
msg.set_content("If you see this, SMTP works.")

ctx = ssl.create_default_context()
if port == 465:
    with smtplib.SMTP_SSL(host, port, context=ctx) as s:
        s.login(user, pw)
        s.send_message(msg)
else:
    with smtplib.SMTP(host, port) as s:
        s.starttls(context=ctx)
        s.login(user, pw)
        s.send_message(msg)

print("sent to", to)
