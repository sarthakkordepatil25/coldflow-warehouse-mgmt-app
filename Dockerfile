FROM eclipse-temurin:21-jdk
WORKDIR /app
COPY . .
RUN find Java/src -name "*.java" > /tmp/sources.txt && javac -encoding UTF-8 -d bin -cp "Java/lib/*" @/tmp/sources.txt
ENV PORT=8080
ENV BIND_ADDRESS=0.0.0.0
ENV COLDFLOW_PRODUCTION=true
EXPOSE 8080
CMD ["java", "-cp", "bin:Java/lib/*", "coldflow.Main"]
