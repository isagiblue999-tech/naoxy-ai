from dotenv import load_dotenv
load_dotenv()

from flask import Flask, render_template, request, jsonify
from langchain.chat_models import init_chat_model
from langchain_core.messages import AIMessage, SystemMessage, HumanMessage

app = Flask(__name__)

# ---------- Model ----------
model = init_chat_model("groq:openai/gpt-oss-120b", temperature=0.9)

# ---------- Mode Selection (Terminal) ----------
print("Choose Your AI Mode :")
print("Press 1 for Angry Mode")
print("Press 2 for Funny Mode")
print("Press 3 for Sad Mode")

try:
    choice = int(input("Tell your Response : "))
except ValueError:
    choice = 2

if choice == 1:
    mode = "You are an Angry agent. You respond aggressively and impatiently."
elif choice == 2:
    mode = "You are a Funny agent. You respond with humor and jokes."
elif choice == 3:
    mode = "You are a Sad agent. You respond sadly and melancholically."
else:
    mode = "You are a Funny agent. You respond with humor and jokes."

identity = "You are Naoxy AI, a personal AI assistant created by Naoxy. Never say you are ChatGPT or made by OpenAI."

SYSTEM_PROMPT = SystemMessage(
    content=f"{identity} {mode}"
)

messages = [SYSTEM_PROMPT]


# ---------- Web Routes ----------
@app.route("/")
def home():
    return render_template("index.html")


@app.route("/chat", methods=["POST"])
def chat():
    global messages
    data = request.get_json()
    prompt = data.get("message", "").strip()

    if not prompt:
        return jsonify({"reply": "", "ended": False})

    # Same '0' to exit behaviour
    if prompt == "0":
        print("\nFinal Conversation History:\n", messages)
        return jsonify({
            "reply": "Session ended. Refresh the page to start a new chat.",
            "ended": True
        })

    messages.append(HumanMessage(content=prompt))
    response = model.invoke(messages)
    messages.append(AIMessage(content=response.content))

    return jsonify({"reply": response.content, "ended": False})


@app.route("/reset", methods=["POST"])
def reset():
    global messages
    messages = [SYSTEM_PROMPT]
    return jsonify({"status": "reset"})


if __name__ == "__main__":
    app.run(debug=True, use_reloader=False, port=5000)